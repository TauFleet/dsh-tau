/**
 * A shell in a tau's box: the box runs its program on a pseudo-terminal
 * there, one `Box.Terminal` call for as long as it runs, and this relays
 * what is typed, the terminal's size and what it writes, and hangs it up by
 * ending the call: SIGHUP for the program, which passes it on to its jobs.
 * Its environment is the box's own, with its run's context and its
 * services'.
 * @module @sleepymug/dsh-tau/shell/box-terminal
 */

import {create} from '@bufbuild/protobuf';
import {
  type TerminalRequest,
  TerminalRequestSchema,
} from '@sleepymug/fleet-protocol/box';
import type {RunBox} from '../tau/ports.ts';
import {messageOf} from '../util/error.ts';
import {Pushed} from '../util/stream.ts';

/** What a shell runs, where, and on how big a terminal. */
export interface ShellStart {
  argv: readonly string[];
  cwd: string;
  cols: number;
  rows: number;
}

/**
 * How a shell's program ended: its exit code, or the signal that ended it; or,
 * if its box was lost, what went wrong.
 */
export interface ShellEnd {
  code: number | null;
  signal: string | null;
  error?: string;
}

/** A shell in a box, as one `Box.Terminal` call. */
export class BoxTerminal {
  private readonly listeners = new Set<(chunk: Uint8Array) => void>();
  private ending: Promise<void> | undefined;

  private constructor(
    private readonly requests: Pushed<TerminalRequest>,
    /** Ends the call, which hangs the terminal up. */
    private readonly cancel: AbortController,
    /** How its program ended; it never fails. */
    readonly done: Promise<ShellEnd>,
  ) {}

  /**
   * Start a shell in a started box.
   * @returns the shell once its program runs.
   */
  static async start(box: RunBox, start: ShellStart): Promise<BoxTerminal> {
    const started = Promise.withResolvers<void>();
    const requests = new Pushed<TerminalRequest>();
    const cancel = new AbortController();
    requests.push(
      create(TerminalRequestSchema, {
        request: {
          case: 'start',
          value: {
            program: {argv: [...start.argv], cwd: start.cwd},
            size: {cols: start.cols, rows: start.rows},
          },
        },
      }),
    );
    let terminal: BoxTerminal | undefined;
    const done = (async (): Promise<ShellEnd> => {
      try {
        for await (const {response} of box.api.terminal(requests, {
          signal: cancel.signal,
        })) {
          switch (response.case) {
            case 'started':
              started.resolve();
              break;
            case 'output':
              terminal?.emit(response.value);
              break;
            case 'exit':
              return {
                code: response.value.code ?? null,
                signal:
                  response.value.signal === '' ? null : response.value.signal,
              };
            default:
              break;
          }
        }
        return {
          code: null,
          signal: null,
          error: "the box said nothing of how the shell's program ended",
        };
      } catch (error) {
        if (cancel.signal.aborted) return {code: null, signal: 'SIGHUP'};
        return {code: null, signal: null, error: messageOf(error)};
      } finally {
        requests.end();
      }
    })();
    void done.then(end => {
      started.reject(new Error(end.error ?? 'the shell ended as it started'));
    });
    terminal = new BoxTerminal(requests, cancel, done);
    await started.promise;
    return terminal;
  }

  /**
   * Have `listener` told what the terminal writes from now on, until the
   * returned stop.
   */
  onOutput(listener: (chunk: Uint8Array) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Type into the terminal. */
  write(data: Uint8Array): void {
    this.requests.push(
      create(TerminalRequestSchema, {request: {case: 'input', value: data}}),
    );
  }

  resize(cols: number, rows: number): void {
    this.requests.push(
      create(TerminalRequestSchema, {
        request: {case: 'resize', value: {cols, rows}},
      }),
    );
  }

  /** Hang the terminal up, by ending its call, and wait until it ended. */
  terminate(): Promise<void> {
    this.ending ??= (async () => {
      this.cancel.abort();
      await this.done;
    })();
    return this.ending;
  }

  private emit(chunk: Uint8Array): void {
    for (const listener of this.listeners) {
      listener(chunk);
    }
  }
}
