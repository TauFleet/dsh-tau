/**
 * The box terminal's tabs: each tab's shell, which it opens in its session's
 * box the first time it shows, or finds again by the tab, as after a reload,
 * and whose output it writes to its screen while it shows. A shell outlives
 * its tab's screen, hidden or unmounted; what it writes meanwhile is not
 * kept, so a screen shown again writes on from then. Closing the tab ends
 * the shell.
 * @module @sleepymug/dsh-tau/client/shell/controller
 */

import type {Store} from '../store.ts';
import type {ShellApi, ShellEnd} from './api.ts';

/**
 * Where a tab's shell is: being opened or found; open; its output cut off, as
 * when the connection dropped; ended; not to be had, as for a session that is
 * not a run's; or failed to open.
 */
export type ShellPhase =
  'starting' | 'open' | 'disconnected' | 'exited' | 'noBox' | 'failed';

/** Where a tab's shell is, and how it ended or failed. */
export interface ShellTabState {
  readonly phase: ShellPhase;
  /** How the shell ended, once it has, if the host said. */
  readonly exit?: ShellEnd;
  /** What went wrong, once it has failed. */
  readonly error?: string;
}

/** What a tab's shell writes to: its terminal screen. */
export interface ShellScreen {
  write(data: Uint8Array): void;
  /** Clear the screen, for a new shell. */
  reset(): void;
  /** The screen's size in cells, once it is laid out. */
  size(): {cols: number; rows: number};
}

/** What a tab sends its shell: what is typed, or the screen's size. */
type Sent = {input: string} | {resize: {cols: number; rows: number}};

/** One tab's shell. */
export class ShellTab {
  readonly store: Store<ShellTabState>;
  private state: ShellTabState = {phase: 'starting'};
  private readonly listeners = new Set<() => void>();
  /** The shell's id, once it is open. */
  private id: string | undefined;
  /** The screen shown, and what stops following for it. */
  private shown: {screen: ShellScreen; stop: AbortController} | undefined;
  /**
   * What is typed and the sizes set, sent one after another, in order; what is
   * typed while a send is under way goes together in the next.
   */
  private readonly queue: Sent[] = [];
  private sending = false;
  private size: {cols: number; rows: number} | undefined;

  constructor(
    private readonly api: ShellApi,
    readonly sessionId: string,
    readonly tab: string,
  ) {
    this.store = {
      getSnapshot: () => this.state,
      subscribe: listener => {
        this.listeners.add(listener);
        return () => {
          this.listeners.delete(listener);
        };
      },
    };
  }

  /**
   * Show the shell on `screen`, opening it if the tab has none, until the
   * returned hide.
   */
  show(screen: ShellScreen): () => void {
    this.shown?.stop.abort();
    const shown = {screen, stop: new AbortController()};
    this.shown = shown;
    if (this.state.phase !== 'exited' && this.state.phase !== 'noBox') {
      void this.run(shown);
    }
    return () => {
      shown.stop.abort();
      if (this.shown === shown) this.shown = undefined;
    };
  }

  /** Type into the shell. */
  type(data: string): void {
    if (this.id === undefined || this.state.phase !== 'open') return;
    const last = this.queue.at(-1);
    if (last !== undefined && 'input' in last) {
      last.input += data;
    } else {
      this.queue.push({input: data});
    }
    void this.send();
  }

  /** The screen's size changed. */
  resize(cols: number, rows: number): void {
    if (this.size?.cols === cols && this.size.rows === rows) return;
    this.size = {cols, rows};
    if (this.id === undefined || this.state.phase !== 'open') return;
    this.queue.push({resize: {cols, rows}});
    void this.send();
  }

  /** Follow the shell again, its output having been cut off. */
  reconnect(): void {
    if (this.shown !== undefined && this.state.phase === 'disconnected') {
      void this.run(this.shown);
    }
  }

  /** Open a new shell in place of one that ended, or failed to open. */
  restart(): void {
    if (this.state.phase !== 'exited' && this.state.phase !== 'failed') return;
    this.id = undefined;
    this.shown?.screen.reset();
    if (this.shown !== undefined) void this.run(this.shown);
  }

  /** End the shell, as its tab closes. */
  async close(): Promise<void> {
    this.shown?.stop.abort();
    this.shown = undefined;
    const id = this.id ?? (await this.find());
    this.id = undefined;
    if (id !== undefined) await this.api.close(id);
  }

  /** Have the shell open, and follow it onto `shown`'s screen while shown. */
  private async run(shown: NonNullable<ShellTab['shown']>): Promise<void> {
    const {screen, stop} = shown;
    this.publish({phase: 'starting'});
    try {
      const id = await this.findOrOpen(screen);
      if (id === undefined) {
        this.publish({phase: 'noBox'});
        return;
      }
      if (stop.signal.aborted) return;
      this.publish({phase: 'open'});
      const ended = await this.follow(id, shown);
      if (stop.signal.aborted) return;
      if (ended !== undefined) this.id = undefined;
      this.publish(ended ?? {phase: 'disconnected'});
    } catch (error) {
      if (stop.signal.aborted) return;
      this.publish(
        this.id === undefined
          ? {phase: 'failed', error: messageOf(error)}
          : {phase: 'disconnected'},
      );
    }
  }

  /** The id of the shell the host has open for the tab, if any. */
  private async find(): Promise<string | undefined> {
    const shells = await this.api.list(this.sessionId);
    return shells.find(shell => shell.tab === this.tab)?.id;
  }

  /**
   * Find the tab's shell again, or open one the size of `screen`.
   * @returns its id; undefined for a session that is not a run's.
   */
  private async findOrOpen(screen: ShellScreen): Promise<string | undefined> {
    this.id ??= await this.find();
    const found = this.id;
    if (found === undefined) {
      const size = this.size ?? screen.size();
      this.id = await this.api.open(this.sessionId, this.tab, size);
      return this.id;
    }
    if (this.size !== undefined) {
      // Found again: its size may be another screen's.
      await this.api.resize(found, this.size.cols, this.size.rows);
    }
    return found;
  }

  /**
   * Write what the shell writes to the screen shown, until its output ends.
   * @returns the tab's state for a shell that ended; undefined for one whose
   *     output was cut off.
   */
  private async follow(
    id: string,
    {screen, stop}: NonNullable<ShellTab['shown']>,
  ): Promise<ShellTabState | undefined> {
    let exit: ShellEnd | undefined;
    const open = await this.api.follow(id, stop.signal, frame => {
      if ('output' in frame) {
        screen.write(bytesOf(frame.output));
      } else {
        exit = frame.exit;
      }
    });
    if (exit !== undefined) return {phase: 'exited', exit};
    return open ? undefined : {phase: 'exited'};
  }

  /** Send what is queued, one after another, unless a send is under way. */
  private async send(): Promise<void> {
    if (this.sending) return;
    this.sending = true;
    try {
      for (let item = this.queue.shift(); item; item = this.queue.shift()) {
        if (this.id !== undefined) await this.deliver(this.id, item);
      }
    } finally {
      this.sending = false;
    }
  }

  private async deliver(id: string, item: Sent): Promise<void> {
    try {
      if ('input' in item) {
        await this.api.input(id, item.input);
      } else {
        await this.api.resize(id, item.resize.cols, item.resize.rows);
      }
    } catch {
      // A shell gone meanwhile: its output's end says so.
    }
  }

  private publish(state: ShellTabState): void {
    this.state = state;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/** Every tab's shell, by session and tab. */
export class ShellTabs {
  private readonly tabs = new Map<string, ShellTab>();

  constructor(private readonly api: ShellApi) {}

  /** A tab's shell, made the first time it is asked for. */
  get(sessionId: string, tab: string): ShellTab {
    const key = `${sessionId}\n${tab}`;
    let shell = this.tabs.get(key);
    if (shell === undefined) {
      shell = new ShellTab(this.api, sessionId, tab);
      this.tabs.set(key, shell);
    }
    return shell;
  }

  /** A tab closed: end its shell, and forget it. */
  async close(sessionId: string, tab: string): Promise<void> {
    const key = `${sessionId}\n${tab}`;
    const shell = this.tabs.get(key) ?? new ShellTab(this.api, sessionId, tab);
    this.tabs.delete(key);
    await shell.close();
  }
}

/** The bytes base64 `text` encodes. */
function bytesOf(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
