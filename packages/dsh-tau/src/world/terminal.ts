/**
 * A terminal in a tau's box, such as the web UI's sidebar terminal of the
 * session: the box runs the shell on a pseudo-terminal there, one
 * `Box.Terminal` call for as long as it runs, and this handle relays its
 * input, output and size, and hangs it up by ending the call. The box says
 * nothing of a terminal's activity, nor of its foreground process group,
 * which it signals none of: a terminal is never idle but once it has ended,
 * so dsh's terminal controller reclaims none nobody has open, which holds
 * its box (./box-subprocess.ts) until it is closed. Its environment, as a
 * process's in a box, leaves out dsh's own variables, which tell of the
 * host.
 * @module @sleepymug/dsh-tau/world/terminal
 */

import {PassThrough} from 'node:stream';
import {create, type MessageInitShape} from '@bufbuild/protobuf';
import type {
  SubprocessOutcome,
  SubprocessTerminalActivity,
  SubprocessTerminalForeground,
  SubprocessTerminalHandle,
  SubprocessTerminalSignal,
  SubprocessTerminalSpawnSpec,
} from '@deepseek-ai/dsh-subprocess';
import {
  type ProgramSchema,
  type TerminalRequest,
  TerminalRequestSchema,
} from '@sleepymug/fleet-protocol/box';
import type {RunBox} from '../tau/ports.ts';
import {Pushed} from '../util/stream.ts';

/**
 * What dsh gives a process that tells of the host, and is false in a box, whose
 * own the box keeps: where its programs are, and its home.
 */
const HOST_ONLY: ReadonlySet<string> = new Set(['PATH', 'HOME']);

/**
 * The environment a process in a box is given of what dsh gives it: all but
 * dsh's own variables, `DSH_*`, and the host's PATH and HOME, which tell of
 * the host, so that the box's own stand; and but a name dsh gives no value,
 * which dsh removes from its own environment, the host's, of which a box has
 * nothing to remove.
 */
export function boxEnv(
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
export function programOf(
  argv: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | null | undefined>> | undefined,
): MessageInitShape<typeof ProgramSchema> {
  return {argv: [...argv], cwd, env: boxEnv(env)};
}

/** A terminal in a tau's box, as dsh's terminal controller handles it. */
export class BoxTerminal implements SubprocessTerminalHandle {
  private ending: Promise<void> | undefined;
  private gone = false;

  private constructor(
    private readonly requests: Pushed<TerminalRequest>,
    /** Ends the call, which hangs the terminal up. */
    private readonly cancel: AbortController,
    readonly pid: number,
    readonly output: PassThrough,
    readonly done: Promise<SubprocessOutcome>,
  ) {
    void done
      .finally(() => {
        this.gone = true;
      })
      .catch(() => {});
  }

  /**
   * Start a terminal in a started box.
   * @returns the handle once the shell runs.
   */
  static async start(
    box: RunBox,
    spec: SubprocessTerminalSpawnSpec,
  ): Promise<BoxTerminal> {
    spec.signal?.throwIfAborted();
    const started = Promise.withResolvers<number>();
    const output = new PassThrough();
    const requests = new Pushed<TerminalRequest>();
    const cancel = new AbortController();
    requests.push(
      create(TerminalRequestSchema, {
        request: {
          case: 'start',
          value: {
            program: programOf(spec.argv, spec.cwd, spec.env),
            size: {cols: spec.cols, rows: spec.rows},
            term: spec.terminalType ?? '',
            graceMs: spec.graceMs,
          },
        },
      }),
    );
    const done = (async (): Promise<SubprocessOutcome> => {
      try {
        for await (const {response} of box.api.terminal(requests, {
          signal: cancel.signal,
        })) {
          switch (response.case) {
            case 'started':
              started.resolve(response.value.pid);
              break;
            case 'output':
              output.write(Buffer.from(response.value));
              break;
            case 'exit':
              return {
                exitCode: response.value.code ?? null,
                signal: (response.value.signal === ''
                  ? null
                  : response.value.signal) as NodeJS.Signals | null,
              };
            default:
              break;
          }
        }
        throw new Error(
          "dsh-tau: the box said nothing of how the terminal's program ended",
        );
      } finally {
        requests.end();
        // The output ends after what the shell wrote, whether it exited or the
        // box was lost.
        output.end();
      }
    })();
    done.catch((error: unknown) => {
      started.reject(error);
    });
    return new BoxTerminal(
      requests,
      cancel,
      await started.promise,
      output,
      done,
    );
  }

  async write(data: string): Promise<void> {
    this.requests.push(
      create(TerminalRequestSchema, {
        request: {case: 'input', value: Buffer.from(data)},
      }),
    );
  }

  async resize(cols: number, rows: number): Promise<void> {
    this.requests.push(
      create(TerminalRequestSchema, {
        request: {case: 'resize', value: {cols, rows}},
      }),
    );
  }

  /** The box does not say which process group holds the terminal. */
  async inspectForeground(): Promise<SubprocessTerminalForeground | undefined> {
    return undefined;
  }

  /** Idle once the terminal has ended; unknown until then. */
  async inspectActivity(): Promise<SubprocessTerminalActivity> {
    return this.gone
      ? {state: 'idle', revision: 1}
      : {state: 'unknown', revision: 0};
  }

  /** The box signals no process group of a terminal's: none is signalled. */
  async signalForeground(_signal: SubprocessTerminalSignal): Promise<number> {
    return 0;
  }

  /**
   * Hang the terminal up, by ending its call, and wait until it ended; a box
   * lost takes it along.
   */
  terminate(): Promise<void> {
    this.ending ??= (async () => {
      this.cancel.abort();
      await this.done.then(
        () => {},
        () => {},
      );
    })();
    return this.ending;
  }
}
