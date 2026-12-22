/**
 * fleet's gateway, for tests: a fake of the runs' {@link FleetPort}, whose
 * boxes are folders, each serving the box's API, `fleet.box.v1.Box`, in the
 * test's own process, as far as the runs, the box world and a harness use it:
 * trees put and got, what is at a path, programs spawned, as the test says
 * each ends, and terminals.
 * @module @sleepymug/dsh-tau/testing/fleet
 */

import {
  lstat,
  mkdir,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import {create} from '@bufbuild/protobuf';
import {timestampFromDate} from '@bufbuild/protobuf/wkt';
import {
  Code,
  ConnectError,
  createClient,
  createRouterTransport,
  type ConnectRouter,
} from '@connectrpc/connect';
import {
  Box,
  FileInfoSchema,
  FileType,
  GetResponseSchema,
  SpawnResponseSchema,
  TerminalResponseSchema,
} from '@sleepymug/fleet-protocol/box';
import {FailureSchema, Reason} from '@sleepymug/fleet-protocol/gateway';
import {
  packTree,
  pathEntry,
  unpackTree,
  writeTar,
} from '@sleepymug/fleet-protocol/pack';
import type {BoxApi, CallerId} from '../harness.ts';
import {
  type BoxSpec,
  type BoxState,
  type CapHolder,
  type FleetBoxPort,
  type FleetPort,
  holderOf,
} from '../runs/ports.ts';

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
    const line: string[] = [];
    for (
      let box = (('box' in holder) ? holder.box : undefined) as
        string | undefined;
      box !== undefined;
      box = this.makers.get(box)
    ) {
      line.push(`box:${box}`);
    }
    line.push(`user:${'user' in holder ? holder.user : this.user}`);
    for (const key of line) {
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
    const holder = holderOf(caller);
    const key = 'box' in holder ? `box:${holder.box}` : `user:${holder.user}`;
    return [...(this.held.get(key) ?? [])]
      .filter(cap => cap.startsWith(`${service}:`))
      .map(cap => cap.slice(service.length + 1));
  }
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
    list: () => fleet.list(),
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
  watchers: Set<(state: BoxState | 'removed') => void>;
}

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
  spawn: (
    program: {argv: string[]; cwd: string},
    write: (stream: 'stdout' | 'stderr', text: string) => void,
    signal: AbortSignal,
  ) => Promise<{code: number | null; signal: string | null}> = async () => ({
    code: 0,
    signal: null,
  });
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
    return id;
  }

  async list(): Promise<Array<{id: string; labels: Record<string, string>}>> {
    return [...this.made].map(([id, {spec}]) => ({id, labels: spec.labels}));
  }

  /**
   * As if someone removed a box's container by other means: the gateway
   * forgets it, and tells no one.
   */
  lose(id: string): void {
    this.made.delete(id);
  }

  box(id: string): FleetBoxPort {
    const known = (reason = Reason.NO_BOX): FakeBox => {
      const box = this.made.get(id);
      if (box === undefined) throw failed(`no box ${id}`, reason);
      return box;
    };
    const set = (box: FakeBox, state: BoxState): void => {
      box.state = state;
      for (const watcher of box.watchers) {
        watcher(state);
      }
    };
    const start = (box: FakeBox): void => {
      if (box.state === 'started') return;
      this.record('start', 'start');
      set(box, 'started');
    };
    const stop = (box: FakeBox): void => {
      this.record('stop', 'stop');
      set(box, 'stopped');
    };
    const api: BoxApi = createClient(
      Box,
      createRouterTransport(
        this.routes(id, () => {
          const box = known(Reason.BOX_GONE);
          if (box.state !== 'started') {
            throw new ConnectError(
              `${id} is not started`,
              Code.FailedPrecondition,
              undefined,
              [{desc: FailureSchema, value: {reason: Reason.NOT_STARTED}}],
            );
          }
          return box;
        }),
      ),
    );
    return {
      id,
      api,
      watch: listener => {
        const box = this.made.get(id);
        listener(box?.state ?? 'removed');
        box?.watchers.add(listener);
        return () => {
          box?.watchers.delete(listener);
        };
      },
      async start() {
        start(known(Reason.BOX_GONE));
      },
      async stop() {
        stop(known());
      },
      remove: async () => {
        const box = known();
        this.record('remove', 'remove');
        this.made.delete(id);
        for (const watcher of box.watchers) {
          watcher('removed');
        }
        await rm(this.root(id), {recursive: true, force: true});
      },
      async put(archive, to) {
        async function* requests() {
          yield {request: {case: 'path' as const, value: to}};
          for await (const chunk of archive) {
            yield {request: {case: 'chunk' as const, value: chunk}};
          }
        }
        await api.put(requests());
      },
      async *get(from) {
        for await (const {chunk} of api.get({path: from})) {
          yield chunk;
        }
      },
    };
  }

  /** The box `id`'s API, each call taking the box as `reached` gives it. */
  private routes(
    id: string,
    reached: () => FakeBox,
  ): (router: ConnectRouter) => void {
    const record = (verb: string, call: string): void => {
      this.record(verb, call);
    };
    const leave = (): Promise<void> => this.leave(id);
    const spawn: FakeFleet['spawn'] = (...args) => this.spawn(...args);
    const at = (path: string): string => join(this.root(id), path);
    return router =>
      router.service(Box, {
        put: async requests => {
          reached();
          const iterator = requests[Symbol.asyncIterator]();
          const first = await iterator.next();
          const to =
            first.done === true || first.value.request.case !== 'path'
              ? ''
              : first.value.request.value;
          this.record('put', `put ${to}`);
          async function* chunks() {
            for (
              let next = await iterator.next();
              next.done !== true;
              next = await iterator.next()
            ) {
              if (next.value.request.case === 'chunk') {
                yield next.value.request.value;
              }
            }
          }
          await unpackTree(chunks(), at(to), {followLinks: true});
          return {};
        },
        get: async function* ({path}) {
          const box = reached();
          record('get', `get ${path}`);
          if (!box.left) {
            box.left = true;
            await leave();
          }
          const info = await lstat(at(path)).catch(() => undefined);
          if (info === undefined) {
            throw new ConnectError(`nothing at ${path}`, Code.NotFound);
          }
          const archive = info.isDirectory()
            ? packTree(at(path))
            : writeTar([(await pathEntry(at(path), basename(path))) as never]);
          for await (const chunk of archive) {
            yield create(GetResponseSchema, {chunk});
          }
        },
        stat: async ({path, follow}) => {
          const box = reached();
          if (!box.left) {
            box.left = true;
            await this.leave(id);
          }
          const info = await (follow ? stat(at(path)) : lstat(at(path))).catch(
            () => undefined,
          );
          if (info === undefined) return {};
          const type = info.isFile()
            ? FileType.FILE
            : info.isDirectory()
              ? FileType.DIRECTORY
              : info.isSymbolicLink()
                ? FileType.SYMLINK
                : FileType.OTHER;
          return {
            info: create(FileInfoSchema, {
              type,
              size: BigInt(info.size),
              mode: info.mode & 0o7777,
              modified: timestampFromDate(info.mtime),
              target: type === FileType.SYMLINK ? await readlink(at(path)) : '',
              version: `${info.ino}:${info.size}:${info.mtimeMs}`,
            }),
          };
        },
        spawn: async function* (requests, context) {
          reached();
          const iterator = requests[Symbol.asyncIterator]();
          const first = await iterator.next();
          const start =
            first.done === true || first.value.request.case !== 'start'
              ? undefined
              : first.value.request.value;
          const program = {
            argv: start?.program?.argv ?? [],
            cwd: start?.program?.cwd ?? '/',
          };
          record('spawn', `spawn ${JSON.stringify(program)}`);
          yield create(SpawnResponseSchema, {
            response: {case: 'started', value: {pid: 1}},
          });
          const written: Array<{stream: 'stdout' | 'stderr'; text: string}> =
            [];
          const {code, signal} = await spawn(
            program,
            (stream, text) => {
              written.push({stream, text});
            },
            context.signal,
          );
          for (const {stream, text} of written) {
            yield create(SpawnResponseSchema, {
              response: {case: stream, value: Buffer.from(text)},
            });
          }
          yield create(SpawnResponseSchema, {
            response: {
              case: 'exit',
              value: {...(code === null ? {} : {code}), signal: signal ?? ''},
            },
          });
        },
        // A terminal that writes back what is typed, and whose program exits,
        // with 0, as `exit` is typed.
        terminal: async function* (requests) {
          reached();
          const iterator = requests[Symbol.asyncIterator]();
          const first = await iterator.next();
          const start =
            first.done === true || first.value.request.case !== 'start'
              ? undefined
              : first.value.request.value;
          record(
            'terminal',
            `terminal ${JSON.stringify({
              argv: start?.program?.argv ?? [],
              cwd: start?.program?.cwd ?? '/',
              cols: start?.size?.cols,
              rows: start?.size?.rows,
            })}`,
          );
          yield create(TerminalResponseSchema, {
            response: {case: 'started', value: {pid: 1}},
          });
          for (
            let next = await iterator.next();
            next.done !== true;
            next = await iterator.next()
          ) {
            const {request} = next.value;
            if (request.case === 'resize') {
              record(
                'resize',
                `resize ${request.value.cols}x${request.value.rows}`,
              );
            } else if (request.case === 'input') {
              if (Buffer.from(request.value).toString() === 'exit\n') {
                yield create(TerminalResponseSchema, {
                  response: {case: 'exit', value: {code: 0, signal: ''}},
                });
                return;
              }
              yield create(TerminalResponseSchema, {
                response: {case: 'output', value: request.value},
              });
            }
          }
        },
      });
  }

  /** Put what the agent left in the box `id`, as `left` says. */
  private async leave(id: string): Promise<void> {
    for (const [path, what] of Object.entries(this.left).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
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
