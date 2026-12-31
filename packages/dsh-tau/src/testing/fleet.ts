/**
 * fleet's gateway, for tests: a fake of the runs' {@link FleetPort}, whose
 * boxes are folders, each serving the box's API in the test's own process
 * (./box-api.ts).
 * @module @sleepymug/dsh-tau/testing/fleet
 */

import {mkdir, rm, symlink, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {
  Code,
  ConnectError,
  createClient,
  createRouterTransport,
} from '@connectrpc/connect';
import {Box} from '@sleepymug/fleet-protocol/box';
import {FailureSchema, Reason} from '@sleepymug/fleet-protocol/gateway';
import type {BoxApi, CallerId} from '../harness.ts';
import {
  type BoxSpec,
  type BoxState,
  type CapHolder,
  type FleetBoxPort,
  type FleetPort,
  holderOf,
} from '../runs/ports.ts';
import {FakeBoxApi, type Spawn} from './box-api.ts';

/**
 * What the agent leaves in the box, by path: a file's text, null for a
 * folder, or `{ link }` for a symlink.
 */
export type Left = Record<string, string | null | {link: string}>;

/**
 * A failure of the gateway's, with its reason, as the fleet SDK's client throws
 * one.
 */
function failed(message: string, reason: Reason): ConnectError {
  return new ConnectError(message, Code.NotFound, undefined, [
    {desc: FailureSchema, value: {reason}},
  ]);
}

/**
 * The caps a gateway keeps for its one user, `user`, as a test follows them
 * through the runs' {@link FleetPort}: each created granted to its holder's
 * line, the holder, the boxes it was made for, on up, and the user.
 */
export class KeptCaps {
  /** The caps each holder holds, by `user:<id>` or `box:<id>`. */
  private readonly held = new Map<string, Set<string>>();
  /** The box each box was made for, if any. */
  private readonly makers = new Map<string, string | undefined>();

  constructor(private readonly user: string) {}

  /** A box made, for `maker`. */
  made(id: string, maker: string | undefined): void {
    this.makers.set(id, maker);
  }

  create(cap: string, holder: CapHolder): void {
    for (const key of this.lineOf(holder)) {
      const held = this.held.get(key) ?? new Set<string>();
      this.held.set(key, held);
      held.add(cap);
    }
  }

  destroy(cap: string): void {
    for (const held of this.held.values()) {
      held.delete(cap);
    }
  }

  /** The caps `caller` holds of `service`, each without its name. */
  of(caller: CallerId, service: string): string[] {
    const held = [...(this.held.get(keyOf(holderOf(caller))) ?? [])];
    return held
      .filter(cap => cap.startsWith(`${service}:`))
      .map(cap => cap.slice(service.length + 1));
  }

  /** Whom a cap made for `holder` is granted, each by its key. */
  private lineOf(holder: CapHolder): string[] {
    if ('user' in holder) return [keyOf(holder)];
    const line: string[] = [];
    let box: string | undefined = holder.box;
    while (box !== undefined) {
      line.push(keyOf({box}));
      box = this.makers.get(box);
    }
    return [...line, keyOf({user: this.user})];
  }
}

/** What the caps of `holder` are kept by. */
function keyOf(holder: CapHolder): string {
  return 'box' in holder ? `box:${holder.box}` : `user:${holder.user}`;
}

/**
 * `fleet`, its caps followed in `kept`, as a test of a real gateway follows
 * them.
 */
export function keeping(fleet: FleetPort, kept: KeptCaps): FleetPort {
  return {
    create: async spec => {
      const id = await fleet.create(spec);
      kept.made(id, spec.maker);
      return id;
    },
    box: id => fleet.box(id),
    createCap: async (cap, holder) => {
      await fleet.createCap(cap, holder);
      kept.create(cap, holder);
    },
    destroyCap: async cap => {
      await fleet.destroyCap(cap);
      kept.destroy(cap);
    },
  };
}

/** A box of the fake gateway's. */
interface FakeBox {
  spec: BoxSpec;
  state: BoxState;
  /** Whether what the agent left is in it yet. */
  left: boolean;
  watchers: Set<Watcher>;
}

/** What is told each state of a box. */
type Watcher = (state: BoxState | 'removed') => void;

/**
 * The gateway, as a record of what is done with its boxes, failing the
 * verb `failing` names. Each box has its files in a folder of `work`; what
 * `left` says the agent left is put there once the run's outputs are first
 * got back. A box runs from its start until its stop; its API needs it
 * started. It keeps the caps a service creates, as the gateway does, for its
 * one user, `me` ({@link KeptCaps}).
 */
export class FakeFleet implements FleetPort {
  readonly calls: string[] = [];
  readonly made: Map<string, FakeBox> = new Map();
  failing: string | undefined;
  /** The code the verb {@link failing} names fails with. */
  code: Code = Code.Internal;
  left: Left;
  /**
   * How a process a box spawns, such as a run's init, ends, after writing what
   * it writes: by default at once, with 0, writing nothing.
   */
  spawn: Spawn = async () => ({code: 0, signal: null});
  /**
   * The volumes that are not there, or that hold a file already, by the name a
   * box mounts each by; any other is there, and empty.
   */
  readonly volumes: Map<string, 'missing' | 'full'> = new Map();
  private boxCount = 0;

  constructor(
    private readonly work: string,
    left: Left = {},
  ) {
    this.left = {...left};
  }

  /** The caps it keeps, as the gateway keeps them across dsh's restarts. */
  readonly kept: KeptCaps = new KeptCaps('me');

  async createCap(cap: string, holder: CapHolder): Promise<void> {
    this.kept.create(cap, holder);
  }

  async destroyCap(cap: string): Promise<void> {
    this.kept.destroy(cap);
  }

  /** Where a box has its files, on this machine. */
  root(id: string): string {
    return join(this.work, 'boxes', id);
  }

  async create(spec: BoxSpec): Promise<string> {
    const {mounts = []} = spec;
    for (const {volume} of mounts) {
      if (this.volumes.get(volume) !== 'missing') continue;
      throw failed(`fleet: no volume ${volume}`, Reason.NO_VOLUME);
    }
    const id = `box-${(++this.boxCount).toString(16).padStart(16, '0')}`;
    this.record('create', `create ${id}`);
    this.kept.made(id, spec.maker);
    this.made.set(id, {
      spec,
      state: 'stopped',
      left: false,
      watchers: new Set(),
    });
    await mkdir(this.root(id), {recursive: true});
    for (const {volume, path} of mounts) {
      const at = join(this.root(id), path);
      await mkdir(at, {recursive: true});
      const isFull = this.volumes.get(volume) === 'full';
      if (isFull) await writeFile(join(at, 'old.md'), 'old\n');
    }
    return id;
  }

  /**
   * As if someone removed a box's container by other means: the gateway
   * forgets it, and tells no one.
   */
  lose(id: string): void {
    this.made.delete(id);
  }

  box(id: string): FleetBoxPort {
    const served = new FakeBoxApi({
      at: path => join(this.root(id), path),
      reached: () => {
        this.needStarted(id);
      },
      leave: () => this.leave(id),
      record: (verb, call) => {
        this.record(verb, call);
      },
      spawn: (...args) => this.spawn(...args),
    });
    const transport = createRouterTransport(router => {
      served.routes(router);
    });
    const api: BoxApi = createClient(Box, transport);
    return {
      id,
      api,
      watch: listener => this.watch(id, listener),
      start: async () => {
        this.start(id);
      },
      stop: async () => {
        const box = this.known(id);
        this.record('stop', 'stop');
        tell(box, 'stopped');
      },
      remove: () => this.remove(id),
      put: async (archive, to) => {
        await api.put(putRequests(archive, to));
      },
      async *get(from) {
        for await (const {chunk} of api.get({path: from})) {
          yield chunk;
        }
      },
    };
  }

  /** The box `id`; none fails, as the gateway does, for `reason`. */
  private known(id: string, reason: Reason = Reason.NO_BOX): FakeBox {
    const box = this.made.get(id);
    if (box === undefined) throw failed(`no box ${id}`, reason);
    return box;
  }

  /** Refuse a call of the box `id`'s API, unless it is started. */
  private needStarted(id: string): void {
    const {state} = this.known(id, Reason.BOX_GONE);
    if (state === 'started') return;
    throw new ConnectError(
      `${id} is not started`,
      Code.FailedPrecondition,
      undefined,
      [{desc: FailureSchema, value: {reason: Reason.NOT_STARTED}}],
    );
  }

  private watch(id: string, listener: Watcher): () => void {
    const box = this.made.get(id);
    listener(box?.state ?? 'removed');
    box?.watchers.add(listener);
    return () => {
      box?.watchers.delete(listener);
    };
  }

  private start(id: string): void {
    const box = this.known(id, Reason.BOX_GONE);
    if (box.state === 'started') return;
    this.record('start', 'start');
    tell(box, 'started');
  }

  private async remove(id: string): Promise<void> {
    const box = this.known(id);
    this.record('remove', 'remove');
    this.made.delete(id);
    for (const watcher of box.watchers) {
      watcher('removed');
    }
    await rm(this.root(id), {recursive: true, force: true});
  }

  /** Put what the agent left in the box `id`, as `left` says, once. */
  private async leave(id: string): Promise<void> {
    const box = this.known(id);
    if (box.left) return;
    box.left = true;
    const left = Object.entries(this.left);
    left.sort(([a], [b]) => a.localeCompare(b));
    for (const [path, what] of left) {
      const at = join(this.root(id), path);
      await mkdir(dirname(at), {recursive: true});
      if (what === null) {
        await mkdir(at, {recursive: true});
      } else if (typeof what === 'string') {
        await writeFile(at, what);
      } else {
        await symlink(what.link, at);
      }
    }
  }

  /** Record a call; the verb `failing` names fails, as the gateway's do. */
  private record(verb: string, call: string): void {
    this.calls.push(call);
    if (verb === this.failing) {
      throw new ConnectError(`${verb} failed`, this.code);
    }
  }
}

/** Put a box in `state`, and tell who watches it. */
function tell(box: FakeBox, state: BoxState): void {
  box.state = state;
  for (const watcher of box.watchers) {
    watcher(state);
  }
}

/** What a put of `archive` into the folder `to` asks: where, then its bytes. */
async function* putRequests(archive: AsyncIterable<Uint8Array>, to: string) {
  yield {request: {case: 'path' as const, value: to}};
  for await (const chunk of archive) {
    yield {request: {case: 'chunk' as const, value: chunk}};
  }
}
