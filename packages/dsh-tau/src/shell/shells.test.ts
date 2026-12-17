import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {manualPlatform, type ManualPlatform} from '../testing/platform.ts';
import {FakeFleet} from '../testing/fleet.ts';
import {SessionBox} from '../runs/session-box.ts';
import {SHELL_PATH, shellRoutes} from './routes.ts';
import {type ShellFrame, Shells} from './shells.ts';

const SESSION = 'session-11111111-1111-4111-8111-111111111111';

/** How long the test's boxes idle before they are stopped. */
const IDLE = 1000;

/** Let what is queued run. */
function settled(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 10));
}

/** The shells of one run's session, whose box is the fake gateway's. */
async function make(t: {after(fn: () => Promise<void>): void}): Promise<{
  shells: Shells;
  fleet: FakeFleet;
  platform: ManualPlatform;
}> {
  const work = await mkdtemp(join(tmpdir(), 'dsh-arun-shells-'));
  t.after(() => rm(work, {recursive: true, force: true}));
  const fleet = new FakeFleet(work);
  const platform = manualPlatform();
  const box = new SessionBox({
    sessionId: SESSION,
    box: await fleet.create({labels: {}, env: {}, services: []}),
    fleet,
    platform,
    idleStopMs: IDLE,
    rebuild: () => Promise.reject(new Error('no rebuild here')),
  });
  box.follow();
  let ids = 0;
  const shells = new Shells({
    runs: {
      runOf: sessionId => (sessionId === SESSION ? sessionId : undefined),
      cwdOf: () => '/run/work',
      hold: (_sessionId, occupant) => box.hold(occupant),
    },
    newId: () => `shell-${++ids}`,
  });
  t.after(async () => {
    await shells.closeAll();
    await box.close();
  });
  fleet.calls.length = 0;
  return {shells, fleet, platform};
}

/** Collect a follower's frames as they come, until they end. */
function collect(frames: AsyncIterable<ShellFrame> | undefined): {
  got: ShellFrame[];
  ended: Promise<void>;
} {
  assert.ok(frames !== undefined);
  const got: ShellFrame[] = [];
  const ended = (async () => {
    for await (const frame of frames) {
      got.push(frame);
    }
  })();
  return {got, ended};
}

/** What the output frames say, as text. */
function written(frames: ShellFrame[]): string {
  return frames
    .map(frame =>
      'output' in frame ? Buffer.from(frame.output, 'base64').toString() : '',
    )
    .join('');
}

test("a shell opens in its session's box, holds it, and relays what is typed, its size and what it writes until it is closed", async t => {
  const {shells, fleet, platform} = await make(t);
  const id = await shells.open(SESSION, 'tab-1', {cols: 80, rows: 24});
  assert.equal(id, 'shell-1');
  assert.deepEqual(fleet.calls, [
    'start',
    `terminal ${JSON.stringify({argv: ['/bin/bash', '-l'], cwd: '/run/work', cols: 80, rows: 24})}`,
  ]);
  assert.deepEqual(shells.list(SESSION), [{id, tab: 'tab-1'}]);

  const {got, ended} = collect(shells.follow(id, new AbortController().signal));
  assert.ok(shells.input(id, 'ls\n'));
  assert.ok(shells.resize(id, 100, 30));
  await settled();
  assert.equal(written(got), 'ls\n');
  assert.equal(fleet.calls.at(-1), 'resize 100x30');

  platform.advance(5 * IDLE);
  await settled();
  assert.notEqual(fleet.calls.at(-1), 'stop', 'an open shell keeps its box');

  assert.ok(await shells.close(id));
  await ended;
  assert.deepEqual(got.at(-1), {exit: {code: null, signal: 'SIGHUP'}});
  assert.deepEqual(shells.list(SESSION), []);
  platform.advance(IDLE);
  await settled();
  assert.equal(fleet.calls.at(-1), 'stop');
});

test('a shell ends as its program exits, and each follower is told how', async t => {
  const {shells} = await make(t);
  const id = await shells.open(SESSION, 'tab-1', {cols: 80, rows: 24});
  assert.ok(id !== undefined);
  const first = collect(shells.follow(id, new AbortController().signal));
  const second = collect(shells.follow(id, new AbortController().signal));
  shells.input(id, 'exit\n');
  await Promise.all([first.ended, second.ended]);
  for (const {got} of [first, second]) {
    assert.deepEqual(got, [{exit: {code: 0, signal: null}}]);
  }
  assert.deepEqual(shells.list(SESSION), []);
});

test('the routes open a shell, stream what it writes as lines of JSON, take what is typed, and close it', async t => {
  const {shells} = await make(t);
  const routes = new Map(shellRoutes(shells).map(route => [route.path, route]));
  const call = async (
    name: string,
    init: {query?: string; body?: unknown} = {},
  ): Promise<Response> => {
    const route = routes.get(`${SHELL_PATH}/${name}`);
    assert.ok(route !== undefined);
    const url = `http://dsh${SHELL_PATH}/${name}${init.query ?? ''}`;
    return await route.fetch(
      init.body === undefined
        ? new Request(url)
        : new Request(url, {method: 'POST', body: JSON.stringify(init.body)}),
    );
  };

  const opened = await call('open', {
    body: {sessionId: SESSION, tab: 'tab-1', cols: 80, rows: 24},
  });
  const {id} = (await opened.json()) as {id: string};
  assert.deepEqual(
    await (await call('list', {query: `?sessionId=${SESSION}`})).json(),
    {shells: [{id, tab: 'tab-1'}]},
  );

  const output = await call('output', {query: `?id=${id}`});
  assert.equal(output.headers.get('content-type'), 'application/x-ndjson');
  const text = output.text();
  await call('input', {body: {id, data: 'hi\n'}});
  await settled();
  await call('close', {body: {id}});
  assert.deepEqual(
    (await text)
      .trim()
      .split('\n')
      .map(line => JSON.parse(line) as unknown),
    [
      {output: Buffer.from('hi\n').toString('base64')},
      {exit: {code: null, signal: 'SIGHUP'}},
    ],
  );
});
