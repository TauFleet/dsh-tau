/**
 * The shells open in runs' boxes, by id: each a login bash in its run's
 * working directory, the agent's, which holds the box, so it is not
 * stopped for being idle while the shell is open, and started if it was. A
 * shell lasts until its program exits, it is closed, its box is lost, as
 * when its session is archived or released, or the shells close, as dsh-arun
 * unloads; nothing else ends it. What it writes goes to whoever follows it
 * then, from then on: nothing is kept to give again.
 * @module @sleepymug/dsh-arun/shell/shells
 */

import type {RunBoxes} from '../runs/ports.ts';
import {Pushed} from '../util/stream.ts';
import {BoxTerminal, type ShellEnd} from './box-terminal.ts';

/** What a shell runs. */
const LOGIN_BASH: readonly string[] = ['/bin/bash', '-l'];

/** What a follower of a shell is told: what it writes, then how it ended. */
export type ShellFrame = {output: string} | {exit: ShellEnd};

/** What the shells are built on. */
export interface ShellsDeps {
  runs: Pick<RunBoxes, 'runOf' | 'hold' | 'cwdOf'>;
  newId: () => string;
}

interface Shell {
  sessionId: string;
  /** The web UI's tab that opened it, which finds it again after a reload. */
  tab: string;
  terminal: BoxTerminal;
}

/** An open shell, as `list` gives it. */
export interface ShellInfo {
  id: string;
  tab: string;
}

/** The shells open in runs' boxes. */
export class Shells {
  private readonly shells = new Map<string, Shell>();

  constructor(private readonly deps: ShellsDeps) {}

  /**
   * Open a shell in a run's session's box, the box started if it is not.
   * @param tab - the web UI's tab that opens it.
   * @returns its id; undefined for a session that is not a run's.
   */
  async open(
    sessionId: string,
    tab: string,
    size: {cols: number; rows: number},
  ): Promise<string | undefined> {
    if (this.deps.runs.runOf(sessionId) === undefined) return undefined;
    const id = this.deps.newId();
    const held = await this.deps.runs.hold(sessionId, {kind: 'terminal', id});
    if (held === undefined) return undefined;
    let terminal: BoxTerminal;
    try {
      terminal = await BoxTerminal.start(held.box, {
        argv: LOGIN_BASH,
        cwd: this.deps.runs.cwdOf(sessionId) as string,
        ...size,
      });
    } catch (error) {
      held.release();
      throw error;
    }
    this.shells.set(id, {sessionId, tab, terminal});
    void terminal.done.then(() => {
      this.shells.delete(id);
      held.release();
    });
    return id;
  }

  /** A session's open shells. */
  list(sessionId: string): ShellInfo[] {
    return [...this.shells]
      .filter(([, shell]) => shell.sessionId === sessionId)
      .map(([id, {tab}]) => ({id, tab}));
  }

  /**
   * Follow a shell until it ends, or the signal aborts: what it writes from
   * now on, base64, then how it ended.
   * @returns undefined for a shell that is not open.
   */
  follow(
    id: string,
    signal: AbortSignal,
  ): AsyncIterable<ShellFrame> | undefined {
    const shell = this.shells.get(id);
    if (shell === undefined) return undefined;
    const frames = new Pushed<ShellFrame>();
    const stop = shell.terminal.onOutput(chunk => {
      frames.push({output: Buffer.from(chunk).toString('base64')});
    });
    const end = (): void => {
      stop();
      frames.end();
    };
    void shell.terminal.done.then(exit => {
      frames.push({exit});
      end();
    });
    if (signal.aborted) {
      end();
    } else {
      signal.addEventListener('abort', end, {once: true});
    }
    return frames;
  }

  /** Type into a shell; whether it is open. */
  input(id: string, data: string): boolean {
    const shell = this.shells.get(id);
    shell?.terminal.write(Buffer.from(data, 'utf8'));
    return shell !== undefined;
  }

  /** Resize a shell's terminal; whether it is open. */
  resize(id: string, cols: number, rows: number): boolean {
    const shell = this.shells.get(id);
    shell?.terminal.resize(cols, rows);
    return shell !== undefined;
  }

  /** Hang a shell up, and wait until it ended; whether it was open. */
  async close(id: string): Promise<boolean> {
    const shell = this.shells.get(id);
    await shell?.terminal.terminate();
    return shell !== undefined;
  }

  /** Hang every shell up, and wait until each ended. */
  async closeAll(): Promise<void> {
    await Promise.all(
      [...this.shells.values()].map(shell => shell.terminal.terminate()),
    );
  }
}
