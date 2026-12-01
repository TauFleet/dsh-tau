import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {ShellApi, ShellFrame, ShellInfo} from './api.ts';
import {ShellTabs, type ShellScreen} from './controller.ts';

const SESSION = 'session-1';

/** Let what is queued run. */
function settled(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 5));
}

/**
 * The shells' routes as a record of the calls made, whose shells write what
 * a test pushes, until it ends them.
 */
class FakeApi implements ShellApi {
  readonly calls: string[] = [];
  readonly shells: ShellInfo[] = [];
  tau = true;
  private readonly followers = new Map<string, (frame: ShellFrame) => void>();
  private readonly ends = new Map<string, (open: boolean) => void>();
  private ids = 0;

  async list(): Promise<ShellInfo[]> {
    this.calls.push('list');
    return [...this.shells];
  }
  async open(
    _sessionId: string,
    tab: string,
    size: {cols: number; rows: number},
  ): Promise<string | undefined> {
    this.calls.push(`open ${tab} ${size.cols}x${size.rows}`);
    if (!this.tau) return undefined;
    const id = `shell-${++this.ids}`;
    this.shells.push({id, tab});
    return id;
  }
  follow(
    id: string,
    signal: AbortSignal,
    frame: (frame: ShellFrame) => void,
  ): Promise<boolean> {
    this.calls.push(`follow ${id}`);
    if (!this.shells.some(shell => shell.id === id)) {
      return Promise.resolve(false);
    }
    this.followers.set(id, frame);
    return new Promise(resolve => {
      this.ends.set(id, resolve);
      signal.addEventListener('abort', () => {
        resolve(true);
      });
    });
  }
  async input(id: string, data: string): Promise<void> {
    this.calls.push(`input ${id} ${JSON.stringify(data)}`);
  }
  async resize(id: string, cols: number, rows: number): Promise<void> {
    this.calls.push(`resize ${id} ${cols}x${rows}`);
  }
  async close(id: string): Promise<void> {
    this.calls.push(`close ${id}`);
    this.exit(id, {code: null, signal: 'SIGHUP'});
  }

  /** The shell writes `text`. */
  write(id: string, text: string): void {
    this.followers.get(id)?.({output: Buffer.from(text).toString('base64')});
  }
  /** The shell's program ends. */
  exit(id: string, end: {code: number | null; signal: string | null}): void {
    this.followers.get(id)?.({exit: end});
    this.forget(id);
  }
  /** The connection to the shell's output drops. */
  drop(id: string): void {
    this.ends.get(id)?.(true);
  }
  private forget(id: string): void {
    const index = this.shells.findIndex(shell => shell.id === id);
    if (index !== -1) this.shells.splice(index, 1);
    this.ends.get(id)?.(true);
  }
}

/** A screen that keeps what it is written, as text. */
function screen(): ShellScreen & {text: string} {
  return {
    text: '',
    write(data) {
      this.text += Buffer.from(data).toString();
    },
    reset() {
      this.text = '';
    },
    size: () => ({cols: 80, rows: 24}),
  };
}

test('a tab opens its shell at its screen size the first time it shows, writes what the shell writes, and sends what is typed in order, what is typed during a send together', async () => {
  const api = new FakeApi();
  const shell = new ShellTabs(api).get(SESSION, 'tab-1');
  const shown = screen();
  shell.show(shown);
  await settled();
  assert.equal(shell.store.getSnapshot().phase, 'open');
  assert.deepEqual(api.calls, ['list', 'open tab-1 80x24', 'follow shell-1']);
  api.write('shell-1', '$ ');
  shell.type('l');
  shell.type('s');
  shell.type('\n');
  shell.resize(100, 30);
  await settled();
  assert.equal(shown.text, '$ ');
  assert.deepEqual(api.calls.slice(3), [
    'input shell-1 "l"',
    'input shell-1 "s\\n"',
    'resize shell-1 100x30',
  ]);
});

test('a tab shown again, as after a reload, finds its shell by the tab, and sizes it to its screen', async () => {
  const api = new FakeApi();
  api.shells.push({id: 'shell-7', tab: 'tab-1'});
  const shell = new ShellTabs(api).get(SESSION, 'tab-1');
  shell.resize(90, 20);
  shell.show(screen());
  await settled();
  assert.deepEqual(api.calls, [
    'list',
    'resize shell-7 90x20',
    'follow shell-7',
  ]);
});

test('a shell that exits says how, and a new one opens in its place on the same screen', async () => {
  const api = new FakeApi();
  const shell = new ShellTabs(api).get(SESSION, 'tab-1');
  const shown = screen();
  shell.show(shown);
  await settled();
  api.write('shell-1', 'bye');
  api.exit('shell-1', {code: 3, signal: null});
  await settled();
  assert.deepEqual(shell.store.getSnapshot(), {
    phase: 'exited',
    exit: {code: 3, signal: null},
  });
  shell.restart();
  await settled();
  assert.equal(shown.text, '');
  assert.equal(shell.store.getSnapshot().phase, 'open');
  assert.equal(api.calls.at(-1), 'follow shell-2');
});

test('a dropped connection leaves the shell open, to follow again', async () => {
  const api = new FakeApi();
  const shell = new ShellTabs(api).get(SESSION, 'tab-1');
  shell.show(screen());
  await settled();
  api.drop('shell-1');
  await settled();
  assert.equal(shell.store.getSnapshot().phase, 'disconnected');
  shell.reconnect();
  await settled();
  assert.equal(shell.store.getSnapshot().phase, 'open');
  assert.equal(api.calls.at(-1), 'follow shell-1');
});

test("a session that is not a tau's has no shell to open", async () => {
  const api = new FakeApi();
  api.tau = false;
  const shell = new ShellTabs(api).get(SESSION, 'tab-1');
  shell.show(screen());
  await settled();
  assert.equal(shell.store.getSnapshot().phase, 'noBox');
});

test('closing a tab ends its shell, even one it never showed since a reload', async () => {
  const api = new FakeApi();
  const tabs = new ShellTabs(api);
  tabs.get(SESSION, 'tab-1').show(screen());
  await settled();
  await tabs.close(SESSION, 'tab-1');
  assert.equal(api.calls.at(-1), 'close shell-1');

  api.shells.push({id: 'shell-9', tab: 'tab-2'});
  await new ShellTabs(api).close(SESSION, 'tab-2');
  assert.equal(api.calls.at(-1), 'close shell-9');
});
