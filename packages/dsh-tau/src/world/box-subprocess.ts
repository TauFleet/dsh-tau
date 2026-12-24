/**
 * `ctx.subprocess` of the boxes of runs' sessions: each run's agent preset's
 * own, for its bash, which runs its session's processes in its box, and
 * nothing else.
 *
 * A process is a run's session's when that session's agent's turn starts
 * it. Its box runs it in a process group of its own, `Box.Spawn`,
 * one call for as long as it runs, in the folder dsh names, and sends what it
 * writes, which is collected here into dsh's in-memory tails, as dsh's bash
 * asks: stdin ignored or given as data, stdout and stderr collected.
 * Collected output has no spill file, since a spill would sit on the host,
 * where the session's file tools do not look. Terminating it, or aborting its
 * signal, ends its group: SIGTERM, as a request, so that its exit is still
 * told; then, after its grace period, the call is cancelled, which has the
 * box end the group, SIGKILL after SIGTERM. Its environment is what dsh gives
 * it, but dsh's own variables, `DSH_*`, which tell of the host, such as its
 * dsh home and its web UI's URL, and are false in a box.
 *
 * Any other process is refused, so a session that is not a run's, as one a
 * person gives a run's preset, runs nothing through it.
 *
 * Not served for a box: terminals, raw pipes and the control channel.
 * @module @sleepymug/dsh-tau/world/box-subprocess
 */

import {randomUUID} from 'node:crypto';
import {create, type MessageInitShape} from '@bufbuild/protobuf';
import type {Context} from '@deepseek-ai/cordis';
import {
  SubprocessExecutableNotFoundError,
  SubprocessRuntime,
} from '@deepseek-ai/dsh-subprocess';
import type {
  SubprocessCollect,
  SubprocessCollectedOutputs,
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessOutputMode,
  SubprocessSpawnSpec,
  SubprocessTerminalEnvironment,
  SubprocessTerminalHandle,
} from '@deepseek-ai/dsh-subprocess';
import {OutputCollector} from '@deepseek-ai/dsh-subprocess-local/output';
import {
  type Exit,
  type ProgramSchema,
  type SpawnRequest,
  SpawnRequestSchema,
} from '@sleepymug/fleet-protocol/box';
import type {Held, Occupant, RunBoxes} from '../runs/ports.ts';
import type {} from '../services.ts';
import {Pushed} from '../util/stream.ts';

/**
 * What dsh gives a process that tells of the host, and is false in a box, whose
 * own the box keeps: where its programs are, and its home.
 */
const HOST_ONLY: ReadonlySet<string> = new Set(['PATH', 'HOME']);

/** `ctx.subprocess` of the boxes alone: any other process is refused. */
export class BoxSubprocessRuntime extends SubprocessRuntime {
  static inject: string[] = ['tauRuns', 'agents'];

  /** The service's own context, whose agents say whose turn makes a call. */
  protected readonly self: Context;
  /** Which sessions are a run's, and their boxes. */
  protected readonly runs: RunBoxes;
  /** A box's processes still running, which this service ends as it unloads. */
  private readonly live = new Set<BoxProcess>();

  constructor(ctx: Context) {
    super(ctx);
    this.self = ctx;
    this.runs = ctx.tauRuns;
    ctx.effect(
      () => async () => {
        const live = [...this.live];
        for (const process of live) {
          process.terminate();
        }
        await Promise.allSettled(live.map(process => process.done));
      },
      'fleet box processes',
    );
  }

  override async resolveExecutable(
    command: string,
    _env?: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ): Promise<string> {
    const session = this.boxSession();
    const {box, release} = await holdBox(this.runs, session, {
      kind: 'call',
      id: randomUUID(),
    });
    try {
      const {path} = await box.api.which(
        {command},
        signal === undefined ? {} : {signal},
      );
      if (path === '') {
        throw new SubprocessExecutableNotFoundError(
          `${command} is not on the box's PATH`,
        );
      }
      return path;
    } finally {
      release();
    }
  }

  /** A box has no terminals. */
  override terminalEnvironment(): Promise<SubprocessTerminalEnvironment> {
    return Promise.reject(noTerminal());
  }

  override spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    const session = this.boxSession();
    spec.signal?.throwIfAborted();
    if (spec.argv.length === 0) {
      throw new Error('dsh-tau: spawn needs a program');
    }
    if (!spec.cwd.startsWith('/')) {
      throw new Error(
        `dsh-tau: spawn needs an absolute working folder, got ${spec.cwd}`,
      );
    }
    if (spec.stdio.control !== undefined) {
      throw new Error('dsh-tau: a box has no control channel');
    }
    if (spec.stdio.stdin === 'pipe') {
      throw new Error(
        "dsh-tau: a box takes stdin only as data; 'pipe' is not served",
      );
    }
    // dsh runs the session's work in its project, which is the agent's
    // working directory in the box.
    const inBox = {...spec, cwd: this.runs.boxPath(session, spec.cwd)};
    const process = new BoxProcess(
      this.runs,
      session,
      inBox,
      collected(spec.stdio.stdout, 'stdout'),
      collected(spec.stdio.stderr, 'stderr'),
    );
    this.live.add(process);
    void process.done
      .finally(() => {
        this.live.delete(process);
      })
      .catch(() => {});
    return process;
  }

  /** A box has no terminals. */
  override spawnTerminal(): Promise<SubprocessTerminalHandle> {
    return Promise.reject(noTerminal());
  }

  /** The run's session the call is for, whose box serves it. */
  private boxSession(): string {
    const session = this.self.agents.currentInitiator()?.session.header.id;
    if (session === undefined || this.runs.runOf(session) === undefined) {
      throw new Error(
        "dsh-tau: this subprocess runtime runs only the processes of a run's session, in its box",
      );
    }
    return session;
  }
}

function noTerminal(): Error {
  return new Error('dsh-tau: a box has no terminals');
}

/**
 * The environment a process in a box is given of what dsh gives it: all but
 * dsh's own variables, `DSH_*`, and the host's PATH and HOME, which tell of
 * the host, so that the box's own stand; and but a name dsh gives no value,
 * which dsh removes from its own environment, the host's, of which a box has
 * nothing to remove.
 */
function boxEnv(
  env: Readonly<Record<string, string | null | undefined>> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env ?? {}).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' &&
        !entry[0].startsWith('DSH_') &&
        !HOST_ONLY.has(entry[0]),
    ),
  );
}

/**
 * A program as a box runs it: its environment what dsh gives it, as {@link
 * boxEnv} keeps it, added to the box's.
 */
function programOf(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | null | undefined>> | undefined,
): MessageInitShape<typeof ProgramSchema> {
  return {argv: [...argv], cwd, env: boxEnv(env)};
}

function collected(
  mode: SubprocessOutputMode,
  name: string,
): SubprocessCollect {
  if (typeof mode !== 'object') {
    throw new Error(
      `dsh-tau: a box only collects ${name}; '${mode}' is not served`,
    );
  }
  return mode;
}

/** A session's started box, which `occupant` occupies until the release. */
async function holdBox(
  runs: RunBoxes,
  session: string,
  occupant: Occupant,
): Promise<Held> {
  const held = await runs.hold(session, occupant);
  if (held === undefined) {
    throw new Error(
      `dsh-tau: ${session} is not a run's session, so it has no box`,
    );
  }
  return held;
}

/** One process in a run's box: one `Box.Spawn` call, for as long as it runs. */
class BoxProcess implements SubprocessHandle {
  readonly stdin = undefined;
  readonly stdout = undefined;
  readonly stderr = undefined;
  readonly control = undefined;
  readonly collected: SubprocessCollectedOutputs;
  readonly done: Promise<SubprocessOutcome>;

  private readonly requests = new Pushed<SpawnRequest>();
  /**
   * Cancels the call, which has the box end the process's group: SIGTERM, then
   * SIGKILL after its grace period.
   */
  private readonly cancel = new AbortController();
  private terminated = false;

  constructor(
    runs: RunBoxes,
    session: string,
    private readonly spec: SubprocessSpawnSpec,
    stdout: SubprocessCollect,
    stderr: SubprocessCollect,
  ) {
    const out = new OutputCollector(stdout.maxBytes, 'stdout', undefined);
    const err = new OutputCollector(stderr.maxBytes, 'stderr', undefined);
    this.collected = {stdout: out, stderr: err};
    this.pushStart();
    // The process occupies its box until it exits.
    const held = holdBox(runs, session, {kind: 'process', id: randomUUID()});
    this.done = this.run(held, out, err);
    void this.done.catch(() => {});
    if (spec.signal !== undefined) this.terminateOn(spec.signal);
  }

  /**
   * End the process's group: SIGTERM, and, once its grace period is over, the
   * call cancelled, which has the box SIGKILL what is left.
   */
  terminate(): void {
    if (this.terminated) return;
    this.terminated = true;
    this.requests.push(requestOf({case: 'signal', value: 'SIGTERM'}));
    const timer = setTimeout(() => {
      this.cancel.abort();
    }, this.spec.graceMs);
    void this.done
      .finally(() => {
        clearTimeout(timer);
      })
      .catch(() => {});
  }

  /**
   * The box answers a process once its group is done with its output, so its
   * end is its exit.
   */
  async waitForExit(signal?: AbortSignal): Promise<boolean> {
    const ended = this.done.then(
      () => true,
      () => true,
    );
    if (signal === undefined) return ended;
    if (signal.aborted) return false;
    return Promise.race([
      ended,
      new Promise<boolean>(resolve => {
        signal.addEventListener(
          'abort',
          () => {
            resolve(false);
          },
          {once: true},
        );
      }),
    ]);
  }

  /** Ask for the program, and give it its stdin, if it has any, whole. */
  private pushStart(): void {
    const {argv, cwd, env, graceMs, stdio} = this.spec;
    const {stdin} = stdio;
    const start = {
      program: programOf(argv, cwd, env),
      stdin: typeof stdin === 'object',
      graceMs,
    };
    this.requests.push(requestOf({case: 'start', value: start}));
    if (typeof stdin === 'object') {
      const data = Buffer.from(stdin.data);
      this.requests.push(requestOf({case: 'stdin', value: data}));
      this.requests.push(requestOf({case: 'closeStdin', value: true}));
    }
  }

  /**
   * Run the process in its box, once that is held, until it exits, collecting
   * what it writes.
   */
  private async run(
    held: Promise<Held>,
    out: OutputCollector,
    err: OutputCollector,
  ): Promise<SubprocessOutcome> {
    const {box, release} = await held;
    try {
      const {signal} = this.cancel;
      let outcome: SubprocessOutcome | undefined;
      for await (const {response} of box.api.spawn(this.requests, {signal})) {
        if (response.case === 'stdout') {
          out.push(Buffer.from(response.value));
        } else if (response.case === 'stderr') {
          err.push(Buffer.from(response.value));
        } else if (response.case === 'exit') {
          outcome = outcomeOf(response.value);
        }
      }
      if (outcome === undefined) {
        throw new Error(
          'dsh-tau: the box said nothing of how the process ended',
        );
      }
      return outcome;
    } finally {
      this.requests.end();
      release();
    }
  }

  /** Terminate the process as `signal` aborts, while it runs. */
  private terminateOn(signal: AbortSignal): void {
    const abort = (): void => {
      this.terminate();
    };
    signal.addEventListener('abort', abort, {once: true});
    void this.done
      .finally(() => {
        signal.removeEventListener('abort', abort);
      })
      .catch(() => {});
  }
}

/** A request of a process's call. */
function requestOf(
  request: MessageInitShape<typeof SpawnRequestSchema>['request'],
): SpawnRequest {
  return create(SpawnRequestSchema, {request});
}

/** How a process ended, as dsh has it. */
function outcomeOf({code, signal}: Exit): SubprocessOutcome {
  return {
    exitCode: code ?? null,
    signal: signal === '' ? null : (signal as NodeJS.Signals),
  };
}

// cordis's loader takes a class plugin as its module's default export.
// eslint-disable-next-line no-restricted-syntax
export default BoxSubprocessRuntime;
