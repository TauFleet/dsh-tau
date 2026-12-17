import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {execFile} from 'node:child_process';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {
  type Call,
  type Outcome as Result,
  type Report,
  type Targets,
} from '@sleepymug/tau/api';
import {readContents} from '@sleepymug/tau/transfer';
import {encodeCall, unpackResult} from '@sleepymug/tau/wire-tar';
import {Code, ConnectError} from '@connectrpc/connect';
import {Agents, descriptors, Runs} from '@sleepymug/tau/rpc';
import {Fleet} from '@sleepymug/fleet';
import {
  DockerDriver,
  fleetPaths,
  FleetGateway,
  MemoryUsers,
  serve,
  systemPlatform as fleetPlatform,
  type User,
} from '@sleepymug/fleet-gateway/gateway';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {fetchOutputs} from '../files.ts';
import type {Admit, Caller, Harness, RunBox} from '../harness.ts';
import {systemPlatform} from '../platform.ts';
import {
  FakeFleet,
  FakeSessions,
  fleetOf,
  type TestBackend,
  type TestBackendOptions,
  testBackend,
} from '../testing/index.ts';
import {
  callOf,
  type EchoHarness,
  echoHarness,
  PROMPT,
} from './echo.test.util.ts';
import {ARCHIVE_GRACE_MS} from './service.ts';

const SIGNAL = new AbortController().signal;

/** A time past every run's archive grace. */
const LATER = new Date(8.64e15);

/** A client of the gateway's, as a host's command is, its user `me`. */
const HOST: Caller = {kind: 'client', user: 'me'};

/** A run's box's run, as the caller of the runs it starts from its box. */
function from(sessionId: string): Caller {
  return {kind: 'run', run: sessionId};
}

/** The runs a test loaded, which it closes as it ends. */
const loaded = new Set<TestBackend>();

/**
 * A folder with the caller's files for a call of the test harness's agent, and
 * the call, which asks for an init if `init`.
 */
async function fixture(
  t: {after(fn: () => Promise<void>): void},
  init = false,
): Promise<{work: string; call: Call}> {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'dsh-tau-test-')));
  t.after(async () => {
    // The runs stop writing in it first.
    for (const backend of loaded) {
      await backend.close();
    }
    loaded.clear();
    await rm(work, {recursive: true, force: true});
  });
  await writeFile(join(work, 'notes.md'), 'buy milk\n');
  await mkdir(join(work, 'site'));
  await writeFile(join(work, 'site', 'index.md'), '# Home\n');
  await mkdir(join(work, 'out'));
  const call = {
    files: {
      notes: 'notes.md',
      site: 'site',
      report: 'out/report.md',
      pages: 'out/pages',
    },
    args: {style: 'terse', init},
  };
  return {work, call};
}

/**
 * What the agent leaves in the box, by path: a file's text, or null for a
 * folder. By default, what the agent declares at the places of its `out` and
 * `replace` files.
 */
type Left = Record<string, string | null>;

const LEFT: Left = {
  '/echo/work/site': null,
  '/echo/work/site/index.md': '# Home\n\nbuy milk\n',
  '/echo/work/site/milk.md': '# Milk\n',
  '/echo/out/report.md': 'Added milk.\n',
  '/echo/out/pages': null,
  '/echo/out/pages/a.md': 'A\n',
};

/** A run set up, as the runs give it. */
type Started = Awaited<ReturnType<TestBackend['service']['submit']>>;

/** The runs, the test harness served on them, and their service, by caller. */
interface Service {
  readonly runs: TestBackend['runs'];
  readonly backend: TestBackend;
  readonly harness: EchoHarness;
  submit(
    caller: Caller,
    start: {agent: string; project?: string},
    call: AsyncIterable<Uint8Array>,
  ): Promise<Started>;
  status: (
    caller: Caller,
    id: string,
  ) => ReturnType<TestBackend['service']['status']>;
  result: (
    caller: Caller,
    id: string,
  ) => ReturnType<TestBackend['service']['result']>;
  trace: (
    caller: Caller,
    id: string,
    signal: AbortSignal,
  ) => ReturnType<TestBackend['service']['trace']>;
  untilEnded(caller: Caller, id: string, signal: AbortSignal): Promise<void>;
  release(caller: Caller, id: string): Promise<void>;
  list: (caller: Caller) => ReturnType<TestBackend['service']['list']>;
  reap(now: Date): Promise<void>;
  followArchive(archived: ReadonlySet<string>): Promise<void>;
  close(): Promise<void>;
}

/** A run, as the service's list gives it. */
type RunStatus = Awaited<ReturnType<Service['list']>>[number];

/**
 * The test harness, or `harness`, on runs in `work`, loaded, with the runs at
 * hand, its boxes the fake gateway's, or `fleet`.
 */
async function make(
  work: string,
  log: (message: string) => void,
  sessions: FakeSessions,
  fleet: NonNullable<TestBackendOptions['fleet']> = new FakeFleet(work, LEFT),
  harness: EchoHarness = echoHarness(),
): Promise<Service> {
  const platform = {...systemPlatform(), log};
  const backend = await testBackend({work, fleet, sessions, platform});
  loaded.add(backend);
  backend.serve(harness);
  const {service, runs} = backend;
  const name = harness.service.name;
  return {
    runs,
    backend,
    harness,
    submit: (caller, start, call) =>
      service.submit(
        harness as Harness,
        caller,
        start,
        admitting(harness, start, call),
        SIGNAL,
      ),
    status: (caller, id) => service.status(name, caller, id),
    result: (caller, id) => service.result(name, caller, id),
    trace: (caller, id, signal) => service.trace(name, caller, id, signal),
    untilEnded: (caller, id, signal) =>
      service.untilEnded(name, caller, id, signal),
    release: (caller, id) => service.release(name, caller, id),
    list: caller => service.list(name, caller),
    reap: now => service.reap(now),
    followArchive: archived => service.followArchive(archived),
    close: () => backend.close(),
  };
}

/** A call's admission by the harness, as `Runs.Submit` has it admitted. */
function admitting(
  harness: EchoHarness,
  start: {agent: string; project?: string},
  call: AsyncIterable<Uint8Array>,
): Admit<unknown> {
  return (folder, signal) => harness.admit(call, start, folder, signal);
}

/** A run's registry entry, as dsh-tau keeps it in `work`. */
async function entryOf(
  work: string,
  sessionId: string,
): Promise<Awaited<ReturnType<TestBackend['runs']['entry']>>> {
  return JSON.parse(
    await readFile(join(work, 'runs', `${sessionId}.json`), 'utf8'),
  ) as Awaited<ReturnType<TestBackend['runs']['entry']>>;
}

/** Where the caller of each run started here has its outputs, by session. */
const deliveries = new Map<string, Targets>();

/** Submit a run of the agent for `call`, packed in `cwd`, as a caller does. */
async function startIn(
  service: Service,
  caller: Caller,
  call: Call,
  cwd: string,
): Promise<Started> {
  const {start, archive, targets} = callOf(call, cwd);
  const started = await service.submit(caller, start, archive);
  deliveries.set(started.sessionId, targets);
  return started;
}

/** Set up a run's box for `call`, packed in `cwd`, without its session. */
async function create(
  service: Service,
  call: Call,
  cwd: string,
): Promise<Started> {
  const {start, archive, targets} = callOf(call, cwd);
  const started = await service.runs.create(
    service.harness as Harness,
    start,
    HOST,
    admitting(service.harness, start, archive),
    SIGNAL,
  );
  deliveries.set(started.sessionId, targets);
  return started;
}

/** How a run ended, as a report has it. */
function resultOf({ok, text, failure}: Report): Result {
  return failure === undefined ? {ok, text} : {ok, text, failure};
}

/**
 * Put a run's result at its caller's paths, as a client's adaptor does, and
 * give back how it ended.
 */
async function deliver(
  sessionId: string,
  archive: AsyncIterable<Uint8Array>,
): Promise<Result> {
  const targets = deliveries.get(sessionId);
  assert.ok(targets !== undefined, `no caller of ${sessionId}`);
  return resultOf(await unpackResult(archive, targets));
}

/**
 * Finish a run as a caller does: wait for it, take its result, numbered 1,
 * put what it gave back where its caller has its outputs, and give back how
 * it ended, which its status, and the service's list, agree with.
 */
async function finish(
  service: Service,
  caller: Caller,
  sessionId: string,
): Promise<Result> {
  await service.untilEnded(caller, sessionId, new AbortController().signal);
  const {result: number, archive} = await service.result(caller, sessionId);
  assert.equal(number, 1);
  const result = await deliver(sessionId, archive);
  const {ok, failure} = result;
  assert.deepEqual(await service.status(HOST, sessionId), {
    state: 'ended',
    result: 1,
    ok,
    ...(failure === undefined ? {} : {failure}),
  });
  assert.deepEqual((await listed(service, sessionId)).result, result);
  return result;
}

/** A run, as the service's list gives it. */
async function listed(service: Service, sessionId: string): Promise<RunStatus> {
  const found = (await service.list(HOST)).find(
    status => status.sessionId === sessionId,
  );
  assert.ok(found !== undefined, `${sessionId} is not listed`);
  return found;
}

/**
 * How a run's agent ended, as dsh's log has it, for a turn that completed with
 * this text.
 */
function completed(text: string): Result {
  return {ok: true, text};
}

/** The calls a box got to spawn processes, each its argv and its folder. */
function spawned(boxes: FakeFleet): unknown[] {
  return boxes.calls
    .filter(call => call.startsWith('spawn '))
    .map(call => {
      const {argv, cwd} = JSON.parse(call.slice('spawn '.length)) as {
        argv: string[];
        cwd: string;
      };
      return {argv, cwd};
    });
}

/** A time `ms` after `at`, an ISO time. */
function after(at: string, ms: number): Date {
  return new Date(Date.parse(at) + ms);
}

/** Once `found` holds, checking as the event loop turns. */
async function until(found: () => Promise<boolean> | boolean): Promise<void> {
  while (!(await found())) {
    await new Promise(resolve => setImmediate(resolve));
  }
}

test('a set-up that fails removes its box and registers nothing', async t => {
  const {work, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  boxes.failing = 'put';
  const service = await make(work, () => {}, new FakeSessions(), boxes);
  await assert.rejects(startIn(service, HOST, call, work), /put failed/u);
  assert.equal(boxes.calls.at(-1), 'remove');
  assert.equal(boxes.made.size, 0);
  assert.deepEqual(await readdir(join(work, 'runs')), []);
});

test("a run starts its box, makes the dsh session in the caller's folder with the prompt, and ends once its agent is done", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  const {promptRequestId, project} = await entryOf(work, sessionId);
  assert.deepEqual(boxes.calls, [
    `create ${(await entryOf(work, sessionId)).box}`,
    'start',
    'put /',
  ]);
  assert.deepEqual(sessions.calls, [
    `create ${sessionId} ${project} echo-preset echo`,
    `prompt ${sessionId} ${promptRequestId} ${PROMPT}`,
  ]);
  assert.notEqual((await entryOf(work, sessionId)).promptedAt, undefined);
  assert.deepEqual(
    {...(await listed(service, sessionId)), createdAt: ''},
    {
      sessionId,
      agent: 'echo',
      project,
      prompt: PROMPT,
      state: 'running',
      createdAt: '',
    },
  );
  assert.deepEqual(await service.status(HOST, sessionId), {state: 'running'});

  const finishing = finish(service, HOST, sessionId);
  sessions.end(sessionId, completed('Done.'));
  assert.deepEqual(await finishing, {ok: true, text: 'Done.'});
  assert.equal(boxes.calls.at(-1), 'stop');
  const status = await listed(service, sessionId);
  assert.equal(status.state, 'finished');
  assert.deepEqual(status.result, {ok: true, text: 'Done.'});
  assert.notEqual(status.endedAt, undefined);
  // The same again, and from a service started later.
  assert.deepEqual(await finish(service, HOST, sessionId), {
    ok: true,
    text: 'Done.',
  });
  const later = await make(work, () => {}, new FakeSessions(), boxes);
  assert.deepEqual(await finish(later, HOST, sessionId), {
    ok: true,
    text: 'Done.',
  });
});

test('a run that succeeded gives back what its agent left, got back from its box, for its caller to put at its paths', async t => {
  const {work, call} = await fixture(t);
  await writeFile(join(work, 'site', 'kept.md'), 'kept\n');
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, completed('Done.'));
  // Ended, packed and checked, and kept for each finish.
  while ((await service.status(HOST, sessionId)).state === 'running') {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(await service.status(HOST, sessionId), {
    state: 'ended',
    result: 1,
    ok: true,
  });
  // Its out and replace files alone are got back.
  assert.deepEqual(
    boxes.calls.filter(
      call => call.startsWith('put') || call.startsWith('get'),
    ),
    [
      'put /',
      'get /echo/work/site',
      'get /echo/out/report.md',
      'get /echo/out/pages',
    ],
  );
  assert.deepEqual(await readdir(join(work, 'runs', sessionId)), [
    'layout',
    'result.tar',
  ]);

  // The service puts nothing at the caller's paths, which it never learns; the
  // caller's adaptor does.
  const {archive} = await service.result(HOST, sessionId);
  await assert.rejects(readFile(join(work, 'out', 'report.md')), /ENOENT/u);
  const result = await deliver(sessionId, archive);
  assert.deepEqual(result, {ok: true, text: 'Done.'});
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );
  assert.deepEqual(await readdir(join(work, 'out', 'pages')), ['a.md']);
  assert.deepEqual((await readdir(join(work, 'site'))).sort(), [
    'index.md',
    'kept.md',
    'milk.md',
  ]);
  assert.equal(
    await readFile(join(work, 'site', 'index.md'), 'utf8'),
    '# Home\n\nbuy milk\n',
  );
  assert.deepEqual(await finish(service, HOST, sessionId), result);
  assert.deepEqual(await readdir(join(work, 'runs', sessionId)), [
    'layout',
    'result.tar',
  ]);
});

test("a run's trace, its session's events, is given back, ended or not, failed or not, to whoever reaches the run", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = await make(
    work,
    () => {},
    sessions,
    new FakeFleet(work, LEFT),
  );
  const {sessionId} = await startIn(service, HOST, call, work);
  const signal = new AbortController().signal;
  const trace = {
    format: 'dsh-session-events',
    events: [
      {type: 'user/message', sessionId},
      {type: 'turn/end', sessionId},
    ],
  };
  assert.deepEqual(await service.trace(HOST, sessionId, signal), trace);
  sessions.end(sessionId, {
    ok: false,
    text: '',
    failure: 'the run was cancelled',
  });
  assert.deepEqual(await finish(service, HOST, sessionId), {
    ok: false,
    text: '',
    failure: 'the run was cancelled',
  });
  assert.deepEqual(await service.trace(HOST, sessionId, signal), trace);
  await assert.rejects(
    service.trace(from(sessionId), sessionId, signal),
    /no run/u,
  );
});

test('a run whose agent did not leave what its agent declares fails, and gives back what it left that fits', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  delete boxes.left['/echo/out/report.md'];
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, completed('Done.'));
  const result = await finish(service, HOST, sessionId);
  assert.equal(result.ok, false);
  assert.equal(result.text, 'Done.');
  assert.match(
    result.failure ?? '',
    /^the run did not leave what the call asks:\n {2}report: \/echo\/out\/report\.md does not exist$/u,
  );
  assert.deepEqual(await readdir(join(work, 'out')), ['pages']);
  assert.deepEqual((await readdir(join(work, 'site'))).sort(), [
    'index.md',
    'milk.md',
  ]);
});

test("what the agent left that does not fit the run fails the run, and is not given back, since the box is the agent's", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const run = async (): Promise<Result> => {
    const {sessionId} = await startIn(service, HOST, call, work);
    sessions.end(sessionId, completed('Done.'));
    return await finish(service, HOST, sessionId);
  };
  // A link that leads out of its file, which is packed as a link, never as what
  // it leads to.
  boxes.left = {...LEFT, '/echo/out/pages/leak': {link: '/etc/passwd'}};
  assert.match(
    (await run()).failure ?? '',
    /^the run did not leave what the call asks:\n {2}pages: \/echo\/out\/pages\/leak: leads to the absolute path \/etc\/passwd/u,
  );
  // A folder where the agent declares a file.
  boxes.left = {...LEFT, '/echo/out/report.md': null};
  assert.match(
    (await run()).failure ?? '',
    /report: \/echo\/out\/report\.md is not a file/u,
  );
  // Each run gave back what fits: the report of the first, the pages of the
  // second.
  assert.deepEqual((await readdir(join(work, 'out'))).sort(), [
    'pages',
    'report.md',
  ]);
  assert.deepEqual(await readdir(join(work, 'out', 'pages')), ['a.md']);
});

test('what a run that failed left is given back, as a run that succeeded gives it', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, {
    ok: false,
    text: '',
    failure: 'the run was cancelled',
  });
  assert.equal((await finish(service, HOST, sessionId)).ok, false);
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );
  assert.deepEqual(await readdir(join(work, 'out', 'pages')), ['a.md']);
});

test('a run ends with why it failed, and is ended, not finished, until a finish gives that back', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = await make(
    work,
    () => {},
    sessions,
    new FakeFleet(work, LEFT),
  );
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, {
    ok: false,
    text: 'Half',
    failure: 'the run failed: rate limited',
  });
  await service.close();
  const later = await make(work, () => {}, sessions, new FakeFleet(work, LEFT));
  const failed = {
    ok: false,
    text: 'Half',
    failure: 'the run failed: rate limited',
  };
  assert.deepEqual(await finish(later, HOST, sessionId), failed);
  const [status] = await later.list(HOST);
  assert.equal(status?.state, 'finished');
});

test('a running run has no result yet, and giving up waiting for it leaves it running', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = await make(
    work,
    () => {},
    sessions,
    new FakeFleet(work, LEFT),
  );
  const {sessionId} = await startIn(service, HOST, call, work);
  await assert.rejects(
    service.result(HOST, sessionId),
    new RegExp(
      `\\[failed_precondition\\] dsh-tau: ${sessionId} has no result yet: it is running$`,
      'u',
    ),
  );
  const waiting = new AbortController();
  const ending = service.untilEnded(HOST, sessionId, waiting.signal);
  waiting.abort(new Error('gone'));
  await assert.rejects(ending, /gone/u);
  assert.deepEqual(await service.status(HOST, sessionId), {state: 'running'});
  sessions.end(sessionId, completed('Done.'));
  assert.deepEqual(await finish(service, HOST, sessionId), {
    ok: true,
    text: 'Done.',
  });
});

test('a start that fails on the way archives the session, and removes its box and its entry', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  sessions.failing = 'prompt';
  await assert.rejects(startIn(service, HOST, call, work), /prompt failed/u);
  assert.deepEqual(
    sessions.calls.map(call => call.split(' ')[0]),
    ['create', 'prompt', 'archive'],
  );
  assert.equal(boxes.calls.at(-1), 'remove');
  assert.deepEqual(await service.list(HOST), []);
});

test('releasing a run while its init runs ends the init, and the run, without its agent', async t => {
  const {work, call} = await fixture(t, true);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  // Its call cancelled, as the box then ends its process group.
  let cancelled = 0;
  boxes.spawn = (_program, _write, signal) =>
    new Promise(resolve => {
      signal.addEventListener('abort', () => {
        cancelled++;
        resolve({code: null, signal: 'SIGTERM'});
      });
    });
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  while (spawned(boxes).length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  await service.release(HOST, sessionId);
  assert.equal(cancelled, 1);
  assert.deepEqual(
    sessions.calls.map(call => call.split(' ')[0]),
    ['create', 'archive'],
  );
  await assert.rejects(service.status(HOST, sessionId), /no run/u);
  await service.close();
});

test("a host that stops while a run's init runs leaves the run to fail, unprompted, its init not run again, once a service started later watches it", async t => {
  const {work, call} = await fixture(t, true);
  const boxes = new FakeFleet(work, LEFT);
  boxes.spawn = (_program, _write, signal) =>
    new Promise(resolve => {
      signal.addEventListener('abort', () => {
        resolve({code: null, signal: 'SIGTERM'});
      });
    });
  const sessions = new FakeSessions();
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  while (spawned(boxes).length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  await service.close();
  assert.equal(sessions.calls.length, 1);
  const laterBoxes = new FakeFleet(work, LEFT);
  const later = await make(work, () => {}, new FakeSessions(), laterBoxes);
  assert.deepEqual(await finish(later, HOST, sessionId), {
    ok: false,
    text: '',
    failure: "dsh stopped during the run's init",
  });
  assert.deepEqual(spawned(laterBoxes), []);
});

test("the runs loaded sweep what a dsh that died left: a session it was setting up, its box and folder, and a run's stray box, and nothing of another dsh's", async t => {
  const {work, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), boxes);
  const {sessionId, box} = await startIn(service, HOST, call, work);
  await service.close();
  const spec = (session: string) => ({
    labels: {'dsh.session': session},
    env: {},
    services: [],
  });
  // A session whose box was made, its entry not yet written; and a box made to
  // set the run's up again, its entry not yet changed.
  const halfMade = 'session-22222222-2222-4222-8222-222222222222';
  await mkdir(join(work, 'runs', halfMade), {recursive: true});
  await writeFile(join(work, 'runs', halfMade, 'layout'), '');
  await boxes.create(spec(halfMade));
  await boxes.create(spec(sessionId));
  // Another dsh's, on the same gateway, and a box of no dsh's.
  const others = await boxes.create(
    spec('session-33333333-3333-4333-8333-333333333333'),
  );
  const bare = await boxes.create({labels: {}, env: {}, services: []});

  // The runs load, and sweep, as a service is made on them.
  await make(work, () => {}, new FakeSessions(), boxes);
  assert.deepEqual([...boxes.made.keys()].sort(), [box, others, bare].sort());
  assert.equal(
    await stat(join(work, 'runs', halfMade)).catch(() => undefined),
    undefined,
  );
  assert.equal((await entryOf(work, sessionId)).box, box);
});

test('a service started later watches the runs that had not ended, and fails one that never got its prompt', async t => {
  const {work, call} = await fixture(t);
  const service = await make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId: running} = await startIn(service, HOST, call, work);
  // As a host that stopped between setting up the box and prompting the session
  // leaves it.
  const {sessionId: unprompted} = await create(service, call, work);
  await service.close();

  // dsh closes a turn a stop cut short as interrupted.
  const sessions = new FakeSessions();
  sessions.end(running, {
    ok: false,
    text: '',
    failure: 'dsh stopped during the run',
  });
  const later = await make(work, () => {}, sessions, new FakeFleet(work, LEFT));
  assert.deepEqual(await finish(later, HOST, running), {
    ok: false,
    text: '',
    failure: 'dsh stopped during the run',
  });
  assert.deepEqual(await finish(later, HOST, unprompted), {
    ok: false,
    text: '',
    failure: 'dsh stopped before the run got its prompt',
  });
  assert.deepEqual(
    (await later.list(HOST)).map(status => status.sessionId),
    [running, unprompted],
  );
});

test('releasing archives the session before it removes the box, and a failed archive keeps both', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId, box} = await startIn(service, HOST, call, work);
  sessions.calls.length = 0;

  sessions.failing = 'archive';
  await assert.rejects(service.release(HOST, sessionId), /archive failed/u);
  assert.ok(boxes.made.has(box));
  await entryOf(work, sessionId);

  await service.release(HOST, sessionId);
  assert.ok(!boxes.made.has(box));
  assert.deepEqual(sessions.calls, [
    `archive ${sessionId}`,
    `archive ${sessionId}`,
  ]);
  // Its agent stops with the archive; nothing is recorded of a run that is
  // gone.
  sessions.end(sessionId, completed('Done.'));
  await assert.rejects(service.result(HOST, sessionId), /no run/u);
  await service.close();
  assert.deepEqual(await readdir(join(work, 'runs')), []);
});

test('a run submits a run from its box as a client does, in its own project, whatever it names', async t => {
  const {work, call} = await fixture(t);
  const service = await make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId: parent} = await startIn(service, HOST, call, work);
  const elsewhere = await mkdtemp(join(tmpdir(), 'tau-elsewhere-'));
  t.after(() => rm(elsewhere, {recursive: true, force: true}));
  // What a session names as its project is not its runs'.
  const {start, archive} = callOf(call, work);
  const {sessionId: child, prompt} = await service.submit(
    from(parent),
    {...start, project: elsewhere},
    archive,
  );
  assert.equal(prompt, PROMPT);
  const entry = await entryOf(work, child);
  assert.deepEqual(entry.caller, from(parent));
  assert.equal(entry.project, await realpath(work));
  assert.equal((await listed(service, child)).parent, parent);
});

test("a run reaches only the runs it started, and a client every run of its user's", async t => {
  const {work, call} = await fixture(t);
  const service = await make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId: parent} = await startIn(service, HOST, call, work);
  const {sessionId: other} = await startIn(service, HOST, call, work);
  const {sessionId: child} = await startIn(service, from(parent), call, work);
  assert.deepEqual(
    (await service.list(from(parent))).map(status => status.sessionId),
    [child],
  );
  assert.deepEqual(await service.list(from(other)), []);
  assert.deepEqual(
    (await service.list(HOST)).map(status => status.sessionId),
    [parent, other, child],
  );
  const signal = new AbortController().signal;
  const reaches = [
    () => service.status(from(other), child),
    () => service.result(from(other), child),
    () => service.trace(from(other), child, signal),
    () => service.untilEnded(from(other), child, signal),
    () => service.release(from(other), child),
    () => service.status(from(child), parent),
  ];
  for (const reach of reaches) {
    await assert.rejects(reach, new RegExp(`no run (${child}|${parent})`, 'u'));
  }
  assert.equal((await service.status(from(parent), child)).state, 'running');
});

test("a run's end releases the runs it started and did not finish, and its release every run it started", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId: parent} = await startIn(service, HOST, call, work);
  const {sessionId: finished} = await startIn(
    service,
    from(parent),
    call,
    work,
  );
  const {sessionId: running} = await startIn(service, from(parent), call, work);
  const {sessionId: grandchild} = await startIn(
    service,
    from(running),
    call,
    work,
  );
  sessions.end(finished, completed('Done.'));
  await finish(service, from(parent), finished);
  sessions.calls.length = 0;

  sessions.end(parent, completed('Done.'));
  await finish(service, HOST, parent);
  while ((await service.list(HOST)).length > 2) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.deepEqual(
    (await service.list(HOST)).map(status => status.sessionId),
    [parent, finished],
  );
  assert.deepEqual(
    sessions.calls.sort(),
    [`archive ${grandchild}`, `archive ${running}`].sort(),
  );

  await service.release(HOST, parent);
  assert.deepEqual(await service.list(HOST), []);
});

test("a run's box is started for its files and processes once, and again after a stop", async t => {
  const {work, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), boxes);
  const {sessionId, box} = await create(service, call, work);
  await boxes.box(box).stop();
  boxes.calls.length = 0;

  assert.equal(
    await service.runs.boxFor('session-00000000-0000-4000-8000-000000000000'),
    undefined,
  );
  assert.equal(await service.runs.boxFor('not-a-run-session'), undefined);
  const [first, second] = await Promise.all([
    service.runs.boxFor(sessionId),
    service.runs.boxFor(sessionId),
  ]);
  assert.equal(first?.id, box);
  assert.equal(second?.id, box);
  await service.runs.stop(sessionId);
  assert.equal((await service.runs.boxFor(sessionId))?.id, box);
  assert.deepEqual(boxes.calls, ['start', 'stop', 'start']);
  // Closing leaves the boxes to the gateway, which stops each once it is idle.
  void service.runs.close();
  assert.deepEqual(boxes.calls, ['start', 'stop', 'start']);

  // As after a restart: the registry says which sessions are a run's, and
  // which their boxes are.
  const later = await make(work, () => {}, new FakeSessions(), boxes);
  assert.equal(later.runs.isRun(sessionId), true);
  assert.equal(later.runs.runOfBox(box), sessionId);
  await later.release(HOST, sessionId);
  assert.equal(later.runs.isRun(sessionId), false);
  assert.equal(await later.runs.boxFor(sessionId), undefined);
  assert.equal(boxes.made.has(box), false);
});

test("archiving a run's session removes its box once the run ended, keeping the run, and unarchiving has it set up again from the call", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId, box} = await startIn(service, HOST, call, work);
  const archiving = service.followArchive(new Set([sessionId]));
  // Its box packs the run's result as the run ends, so it stays until then.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(boxes.made.has(box), true);
  sessions.end(sessionId, completed('Done.'));
  await archiving;
  assert.equal(boxes.made.has(box), false);
  await assert.rejects(service.runs.boxFor(sessionId), /is archived/u);
  // The run is kept: its caller finishes it as before.
  assert.deepEqual(await finish(service, HOST, sessionId), {
    ok: true,
    text: 'Done.',
  });
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );
  assert.equal((await entryOf(work, sessionId)).resetAt, undefined);

  await service.followArchive(new Set());
  boxes.calls.length = 0;
  const again = await service.runs.boxFor(sessionId);
  assert.notEqual(again?.id, box);
  assert.equal((await entryOf(work, sessionId)).box, again?.id);
  assert.equal(service.runs.runOfBox(again?.id ?? ''), sessionId);
  assert.deepEqual(
    boxes.calls.map(call => call.split(' ')[0]),
    ['create', 'start', 'put'],
  );
  // As the run began: what the agent left is gone.
  const rebuilt = again?.id ?? '';
  assert.equal(
    await readFile(join(boxes.root(rebuilt), 'echo', 'in', 'notes.md'), 'utf8'),
    'buy milk\n',
  );
  assert.deepEqual(
    await readdir(join(boxes.root(rebuilt), 'echo', 'work', 'site')),
    ['index.md'],
  );
  assert.notEqual((await entryOf(work, sessionId)).resetAt, undefined);
  boxes.calls.length = 0;
  await service.runs.boxFor(sessionId);
  assert.deepEqual(boxes.calls, []);

  // And so with a box removed by other means, which the gateway says is gone.
  const {resetAt} = await entryOf(work, sessionId);
  await service.runs.stop(sessionId);
  boxes.lose(rebuilt);
  boxes.calls.length = 0;
  const third = await service.runs.boxFor(sessionId);
  assert.equal(boxes.calls[0], `create ${String(third?.id)}`);
  assert.notEqual((await entryOf(work, sessionId)).resetAt, resetAt);
});

test('archiving a session removes the boxes of the runs it started, and of theirs, and of no other', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  // A run, a run it started, which started another.
  const root = await startIn(service, HOST, call, work);
  const caller = root.sessionId;
  const child = await startIn(service, from(caller), call, work);
  const grandchild = await startIn(service, from(child.sessionId), call, work);
  const other = await startIn(service, HOST, call, work);
  // Finished, or the end of the run that started it would delete it.
  sessions.end(grandchild.sessionId, completed('Done.'));
  await finish(service, from(child.sessionId), grandchild.sessionId);
  sessions.end(child.sessionId, completed('Done.'));
  await finish(service, from(caller), child.sessionId);
  for (const {sessionId} of [root, other]) {
    sessions.end(sessionId, completed('Done.'));
  }
  await service.followArchive(new Set([caller]));
  assert.deepEqual(
    [root, child, grandchild, other].map(({box}) => boxes.made.has(box)),
    [false, false, false, true],
  );
  assert.deepEqual(
    (await service.list(HOST)).map(status => status.sessionId),
    [root, child, grandchild, other].map(({sessionId}) => sessionId),
  );
  await service.followArchive(new Set());
  assert.notEqual(
    (await service.runs.boxFor(grandchild.sessionId))?.id,
    undefined,
  );
});

test("a run's end stops its box at once, unless something occupies it, and then as soon as nothing does", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  const process = await service.runs.hold(sessionId, {
    kind: 'process',
    id: 'sleep',
  });
  sessions.end(sessionId, completed('Done.'));
  while ((await service.status(HOST, sessionId)).state === 'running') {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.notEqual(boxes.calls.at(-1), 'stop');
  // Not after the minute a box is idle by default, but at once.
  process?.release();
  await delay(20);
  assert.equal(boxes.calls.at(-1), 'stop');
});

test('releasing a session whose box is gone forgets the session', async t => {
  const {work, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const {sessionId, box} = await create(
    await make(work, () => {}, new FakeSessions(), boxes),
    call,
    work,
  );
  boxes.lose(box);
  // As after a restart.
  const service = await make(work, () => {}, new FakeSessions(), boxes);
  await service.release(HOST, sessionId);
  await assert.rejects(service.status(HOST, sessionId), /no run/u);
});

test("a run's project, where dsh runs its work, is the agent's working directory in its box", async t => {
  const {work, call} = await fixture(t);
  const service = await make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId} = await create(service, call, work);
  const project = await realpath(work);
  const {boxPath} = service.runs;
  assert.equal(boxPath.call(service.runs, sessionId, project), '/echo/work');
  assert.equal(
    boxPath.call(service.runs, sessionId, `${project}/site/index.md`),
    '/echo/work/site/index.md',
  );
  assert.equal(
    boxPath.call(service.runs, sessionId, `${project}-other/a`),
    `${project}-other/a`,
  );
  assert.equal(
    boxPath.call(service.runs, sessionId, '/echo/out/report.md'),
    '/echo/out/report.md',
  );
  assert.equal(
    boxPath.call(service.runs, 'not-a-run-session', project),
    project,
  );
  // As after a restart: the registry gives each session's project.
  const later = await make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  assert.equal(later.runs.boxPath(sessionId, project), '/echo/work');
});

test("a session a run's session started, and one that one started, are members of the run, which work in its box as its session does, until the run is forgotten", async t => {
  const {work, call} = await fixture(t);
  const service = await make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId, box} = await create(service, call, work);
  const {runs} = service;
  const child = 'session-child';
  const grandchild = 'session-grandchild';
  assert.equal(runs.join(child, sessionId), sessionId);
  assert.equal(runs.join(grandchild, child), sessionId);
  const project = await realpath(work);
  for (const member of [child, grandchild]) {
    assert.equal(runs.runOf(member), sessionId);
    assert.equal(runs.cwdOf(member), '/echo/work');
    assert.equal(runs.boxPath(member, `${project}/a`), '/echo/work/a');
    assert.equal((await runs.boxFor(member))?.id, box);
    assert.equal((await runs.entry(member)).sessionId, sessionId);
    assert.equal(runs.harnessOf(member), runs.harnessOf(sessionId));
  }
  // A turn of a member's keeps the run's box from being idle.
  const release = runs.occupy(child, {kind: 'turn', id: child});
  assert.equal(runs.isOccupied(sessionId), true);
  release();

  await service.release(HOST, sessionId);
  assert.equal(runs.runOf(child), undefined);
  assert.equal(runs.runOf(grandchild), undefined);
});

test('only ids of the form the service mints name sessions', async t => {
  const {work} = await fixture(t);
  const service = await make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  for (const id of ['../../etc/passwd', 'session-1', '']) {
    await assert.rejects(
      service.status(HOST, id),
      new RegExp(`no run ${id.replaceAll('.', '\\.')}`, 'u'),
    );
  }
});

test('releasing a run that ended hides it from its callers, and keeps its session and box until the reaper archives the session, after its archive grace, and forgets the run', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, completed('Done.'));
  await finish(service, HOST, sessionId);
  await service.release(HOST, sessionId);
  await assert.rejects(service.status(HOST, sessionId), /no run/u);
  assert.deepEqual(await service.list(HOST), []);
  assert.ok(service.runs.isRun(sessionId));
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));

  const {ended} = await service.runs.entry(sessionId);
  assert.ok(ended !== undefined);
  await service.reap(after(ended.at, ARCHIVE_GRACE_MS - 1));
  assert.ok(service.runs.isRun(sessionId));
  await service.reap(after(ended.at, ARCHIVE_GRACE_MS));
  assert.equal(sessions.calls.at(-1), `archive ${sessionId}`);
  assert.equal(boxes.calls.at(-1), 'remove');
  assert.ok(!service.runs.isRun(sessionId));
  await service.close();
});

test("the reaper leaves a session whose box something occupies, and its archive grace starts again from the box's last use", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = await make(work, () => {}, sessions);
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, completed('Done.'));
  await finish(service, HOST, sessionId);
  const held = await service.runs.hold(sessionId, {
    kind: 'terminal',
    id: 'shell',
  });
  await service.reap(LATER);
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));

  held?.release();
  let usedAt: string | undefined;
  while (usedAt === undefined) {
    await new Promise(resolve => setImmediate(resolve));
    ({usedAt} = await service.runs.entry(sessionId));
  }
  await service.reap(after(usedAt, ARCHIVE_GRACE_MS - 1));
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));
  await service.reap(after(usedAt, ARCHIVE_GRACE_MS));
  assert.equal(sessions.calls.at(-1), `archive ${sessionId}`);
  await service.close();
});

test('the reaper archives the session of a run not yet released, which keeps its entry and its result', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = await make(work, () => {}, sessions);
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, completed('Done.'));
  await service.untilEnded(HOST, sessionId, new AbortController().signal);
  await service.reap(LATER);
  assert.equal(sessions.calls.at(-1), `archive ${sessionId}`);
  assert.ok((await service.runs.entry(sessionId)).archivedAt !== undefined);
  const result = await finish(service, HOST, sessionId);
  assert.equal(result.ok, true);
  await service.close();
});

test('a session archived once, then unarchived, is reaped no more', async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = await make(work, () => {}, sessions);
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, completed('Done.'));
  await finish(service, HOST, sessionId);
  await service.followArchive(new Set([sessionId]));
  await service.followArchive(new Set());
  await service.release(HOST, sessionId);
  await service.reap(LATER);
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));
  assert.ok(service.runs.isRun(sessionId));
  await service.close();
});

test('a service started later reaps the runs released before, from what their entries keep', async t => {
  const {work, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const before = new FakeSessions();
  const first = await make(work, () => {}, before, boxes);
  const {sessionId} = await startIn(first, HOST, call, work);
  before.end(sessionId, completed('Done.'));
  await finish(first, HOST, sessionId);
  await first.release(HOST, sessionId);
  await first.close();

  const sessions = new FakeSessions();
  const later = await make(work, () => {}, sessions, boxes);
  await later.reap(LATER);
  assert.deepEqual(sessions.calls, [`archive ${sessionId}`]);
  assert.ok(!later.runs.isRun(sessionId));
  await later.close();
});

test("a submit is admitted by its harness, its box made with the plain services, the gateway's tau and the harness's own, labelled dsh-tau's way, furnished by the harness, and its session made with the harness's preset", async t => {
  const {work, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  fleet.registered = [
    {name: 'notes', services: ['notes.v1.Notes']},
    {name: 'other', services: ['tau.v1.Agents', 'tau.v1.Runs']},
  ];
  const sessions = new FakeSessions();
  const logged: string[] = [];
  const service = await make(
    work,
    message => logged.push(message),
    sessions,
    fleet,
  );
  const {sessionId, box} = await startIn(service, HOST, call, work);
  assert.deepEqual(fleet.made.get(box)?.spec, {
    labels: {
      'test.label': 'x',
      'dsh.session': sessionId,
      'dsh.service': 'echo',
      'dsh.agent': 'echo',
    },
    env: {RUN: 'yes'},
    services: ['notes', 'tau', 'extra'],
  });
  assert.deepEqual(service.harness.furnished, [box]);
  assert.equal(
    await readFile(join(fleet.root(box), 'echo/in/notes.md'), 'utf8'),
    'buy milk\n',
  );
  assert.equal(
    sessions.calls[0],
    `create ${sessionId} ${work} echo-preset echo`,
  );
  const entry = await entryOf(work, sessionId);
  assert.equal(entry.service, 'echo');
  assert.deepEqual(entry.caller, HOST);
  assert.equal(entry.user, 'me');
  assert.equal(entry.cwd, '/echo/work');
  assert.equal(entry.prompt, PROMPT);
  assert.deepEqual(entry.harness, {style: 'terse'});
  assert.equal(entry.files['report']?.place, '/echo/out/report.md');
  assert.equal(service.runs.runOfBox(box), sessionId);
  assert.equal(service.runs.runOfBox('box-ffffffffffffffff'), undefined);
  assert.equal(service.runs.cwdOf(sessionId), '/echo/work');
  assert.match(
    logged.join('\n'),
    new RegExp(`created ${sessionId} of echo in ${box}`, 'u'),
  );
});

test("a box that is no run's reaches the runs it started, in the folder of the runs of boxes, its owner's, and a harness reaches its own runs alone", async t => {
  const {work, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), fleet);
  const other = service.backend.serve(echoHarness('other'));
  const box = await fleet.create({labels: {}, env: {}, services: []});
  const boxes: Caller = {kind: 'box', box, owner: 'me'};
  const {sessionId: fromBox} = await startIn(service, boxes, call, work);
  const {start, archive} = callOf(call, work);
  const elsewhere = await other(HOST).submit(archive, start, SIGNAL);
  assert.deepEqual(
    (await service.list(boxes)).map(({sessionId}) => sessionId),
    [fromBox],
  );
  assert.deepEqual(
    (await service.list(HOST)).map(({sessionId}) => sessionId),
    [fromBox],
  );
  assert.deepEqual(
    (await other(HOST).runs(SIGNAL)).map(({id}) => id),
    [elsewhere],
  );
  await assert.rejects(service.status(HOST, elsewhere), /no run/u);
  const entry = await entryOf(work, fromBox);
  assert.equal(entry.project, join(work, 'boxes'));
  assert.equal(entry.user, 'me');
});

test("a box set up again is furnished by its harness from the run's plan, and the runs its run started stay its own, labelled as its", async t => {
  const {work, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), fleet);
  const {sessionId: parent, box} = await startIn(service, HOST, call, work);
  const {sessionId: child, box: childBox} = await startIn(
    service,
    from(parent),
    call,
    work,
  );
  assert.equal(fleet.made.get(childBox)?.spec.labels['dsh.parent'], parent);
  await service.runs.stop(parent);
  fleet.lose(box);
  const again = await service.runs.boxFor(parent);
  assert.ok(again !== undefined && again.id !== box);
  assert.equal(service.harness.furnished.at(-1), again.id);
  assert.equal(service.runs.runOfBox(again.id), parent);
  assert.equal(service.runs.runOfBox(box), undefined);
  assert.deepEqual(
    (await service.list(from(parent))).map(({sessionId}) => sessionId),
    [child],
  );
});

test("the runs a box that is no run's started are released once the gateway removes it, or as the runs load if it is gone", async t => {
  const {work, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  const sessions = new FakeSessions();
  const service = await make(work, () => {}, sessions, fleet);
  const box = await fleet.create({labels: {}, env: {}, services: []});
  const {sessionId: running} = await startIn(
    service,
    {kind: 'box', box, owner: 'me'},
    call,
    work,
  );
  await fleet.box(box).remove();
  await until(async () => (await service.list(HOST)).length === 0);
  assert.ok(sessions.calls.includes(`archive ${running}`));

  // Gone while no dsh followed it.
  const gone = await fleet.create({labels: {}, env: {}, services: []});
  const {sessionId: left} = await startIn(
    service,
    {kind: 'box', box: gone, owner: 'me'},
    call,
    work,
  );
  await service.close();
  fleet.lose(gone);
  const later = await make(work, () => {}, new FakeSessions(), fleet);
  await until(async () => (await later.list(HOST)).length === 0);
  await assert.rejects(later.status(HOST, left), /no run/u);
});

test("a harness's own RPC starts a run with an admission of its own, through the same life", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = await make(work, () => {}, sessions);
  const {start, archive, targets} = callOf(call, work);
  const echo = service.backend.serve(service.harness);
  const id = await echo(HOST).start(
    {...start, agent: 'brought'},
    (folder, signal) => service.harness.admit(archive, start, folder, signal),
    SIGNAL,
  );
  deliveries.set(id, targets);
  assert.equal((await entryOf(work, id)).agent, 'brought');
  sessions.end(id, completed('Done.'));
  assert.deepEqual(await finish(service, HOST, id), {ok: true, text: 'Done.'});
});

test("a run whose plan has init runs its harness's init in its box, which it occupies, before the prompt: done ends the run without its agent, packing what its box holds; a prompt is given the session", async t => {
  const {work, call} = await fixture(t, true);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
  let occupied = false;
  boxes.spawn = async (_program, write) => {
    occupied = service.runs.isOccupied(
      [...(await service.list(HOST))].at(-1)?.sessionId ?? '',
    );
    write('stdout', 'By init.\n');
    return {code: 0, signal: null};
  };
  const {sessionId: done} = await startIn(service, HOST, call, work);
  assert.deepEqual(await finish(service, HOST, done), {
    ok: true,
    text: 'By init.\n',
  });
  assert.ok(occupied);
  assert.deepEqual(spawned(boxes), [
    {argv: ['sh', '-c', 'init'], cwd: '/echo/work'},
  ]);
  assert.deepEqual(sessions.calls, [`create ${done} ${work} echo-preset echo`]);
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );

  boxes.spawn = async () => ({code: 3, signal: null});
  const {sessionId: prompted} = await startIn(service, HOST, call, work);
  await until(() =>
    sessions.calls.some(made => made.startsWith(`prompt ${prompted}`)),
  );
  assert.ok(
    sessions.calls
      .find(made => made.startsWith(`prompt ${prompted}`))
      ?.endsWith(`${PROMPT} (init: 3)`),
  );
});

test("a submit its harness refuses makes no box, a harness's own refusal keeping its code and any other an invalid argument, and a client names its project, an absolute path", async t => {
  const {work, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), boxes);
  const {start, archive} = callOf(call, work);
  await assert.rejects(
    service.submit(HOST, {...start, agent: 'nobody'}, archive),
    (error: unknown) =>
      error instanceof ConnectError && error.code === Code.NotFound,
  );
  await assert.rejects(
    service.submit(
      HOST,
      start,
      encodeCall({files: {}, args: {style: 'terse'}}, readContents([])),
    ),
    (error: unknown) =>
      error instanceof ConnectError &&
      error.code === Code.InvalidArgument &&
      /the call does not fit the agent echo/u.test(error.message),
  );
  await assert.rejects(
    service.submit(
      HOST,
      {agent: 'echo', project: 'here'},
      callOf(call, work).archive,
    ),
    /names its project, an absolute path/u,
  );
  await assert.rejects(
    service.submit(HOST, {agent: 'echo'}, callOf(call, work).archive),
    /names its project, an absolute path/u,
  );
  assert.deepEqual(boxes.calls, []);
  assert.deepEqual(await readdir(join(work, 'runs')).catch(() => []), []);
});

const run = promisify(execFile);

/** The image the real boxes run: $FLEET_TEST_IMAGE, or the gateway's own. */
const IMAGE = process.env.FLEET_TEST_IMAGE ?? DEFAULT_IMAGE;

/** Why the test needs an image that is not there, or false. */
async function absent(image: string): Promise<string | false> {
  return run('docker', ['image', 'inspect', image]).then(
    () => false,
    () => `no Docker image ${image}; pull it with \`docker pull ${image}\``,
  );
}

/** The admin of the real gateway, whose token its client says. */
const ADMIN = 'admin';

/**
 * A gateway in this process, on sockets of the test's, its boxes Docker's,
 * its one user the admin {@link ADMIN}, in memory; and the runs' port over its
 * client, as that admin.
 */
async function realFleet(
  t: {after(fn: () => Promise<void>): void},
  work: string,
): Promise<NonNullable<TestBackendOptions['fleet']>> {
  const paths = fleetPaths(join(work, 'fleet'));
  const gateway = await FleetGateway.open({
    paths,
    driver: new DockerDriver({gatewayDir: paths.gatewayDir}),
    platform: fleetPlatform(() => {}),
    image: IMAGE,
  });
  const users = new MemoryUsers();
  const token = users.add(ADMIN, 'admin');
  const serving = await serve(
    gateway,
    {clients: paths.socket, boxes: paths.gatewaySocket},
    {authenticator: users},
  );
  const client = await Fleet.connect({address: paths.socket, token});
  t.after(async () => {
    await client.close();
    // The gateway leaves its boxes running as it closes; the test's go with it.
    const admin: User = {id: ADMIN, role: 'admin'};
    for (const box of gateway.listBoxes({}, admin)) {
      await gateway.removeBox(box.id, admin).catch(() => {});
    }
    await serving.close();
  });
  return fleetOf(client);
}

test(
  "a real box is laid out by its harness, gives back what its agent left, packed here, and is set up again from the run's plan once its container is gone",
  {skip: await absent(IMAGE)},
  async t => {
    const {work, call} = await fixture(t);
    const sessions = new FakeSessions();
    // No service of its own, which this gateway has not.
    const harness = {...echoHarness(), boxServices: []};
    const service = await make(
      work,
      () => {},
      sessions,
      await realFleet(t, work),
      harness,
    );
    const {sessionId, box} = await create(service, call, work);
    let current = box;
    const exec = async (
      script: string,
    ): Promise<{code: number | null; stdout: string}> => {
      const held = await service.runs.boxFor(sessionId);
      const {exit, stdout} = await (held as RunBox).api.exec({
        program: {argv: ['sh', '-c', script]},
      });
      return {code: exit?.code ?? null, stdout: Buffer.from(stdout).toString()};
    };
    try {
      assert.deepEqual(
        (await exec('find /echo -not -type d')).stdout
          .trim()
          .split('\n')
          .sort(),
        ['/echo/in/notes.md', '/echo/work/site/index.md'],
      );
      assert.equal((await exec('test -d /echo/out/pages')).code, 0);
      assert.equal((await exec('echo "$RUN"')).stdout, 'yes\n');
      assert.equal(
        (
          await exec(
            'echo Added. > /echo/out/report.md && echo A > /echo/out/pages/a.md && ln -s a.md /echo/out/pages/latest && echo more >> /echo/work/site/index.md',
          )
        ).code,
        0,
      );
      assert.deepEqual(
        await service.runs.pack(
          sessionId,
          {ok: true, text: 'Done.'},
          new AbortController().signal,
        ),
        {ok: true, text: 'Done.'},
      );
      assert.deepEqual(
        await deliver(sessionId, await service.runs.result(sessionId)),
        {ok: true, text: 'Done.'},
      );
      assert.equal(
        await readFile(join(work, 'out', 'report.md'), 'utf8'),
        'Added.\n',
      );
      assert.equal(
        await readlink(join(work, 'out', 'pages', 'latest')),
        'a.md',
      );
      assert.equal(
        await readFile(join(work, 'site', 'index.md'), 'utf8'),
        '# Home\nmore\n',
      );

      // Its container removed by other means, the box is made again, as the
      // run began.
      await service.runs.stop(sessionId);
      await run('docker', ['rm', '-f', box]);
      assert.equal(
        (await exec('cat /echo/work/site/index.md')).stdout,
        '# Home\n',
      );
      current = (await entryOf(work, sessionId)).box;
      assert.notEqual(current, box);
      assert.deepEqual(harness.furnished, [box, current]);
    } finally {
      await service.release(HOST, sessionId);
      // The reaper archives the released run's session, removing its box.
      await service.reap(LATER);
    }
    await assert.rejects(
      run('docker', ['container', 'inspect', current]),
      /No such container/u,
    );
  },
);

test("a harness that collects what its runs give back has its run's result be what it collects, in place of what is at each file's place", async t => {
  const {work, call} = await fixture(t);
  const sessions = new FakeSessions();
  const harness: EchoHarness = {
    ...echoHarness(),
    collect: (run, box, into) =>
      fetchOutputs(box, run.files, into, {
        leave: (file, path) => file === 'site' && path === 'milk.md',
      }),
  };
  const service = await make(
    work,
    () => {},
    sessions,
    new FakeFleet(work, LEFT),
    harness,
  );
  const {sessionId} = await startIn(service, HOST, call, work);
  sessions.end(sessionId, completed('Done.'));
  assert.deepEqual(await finish(service, HOST, sessionId), completed('Done.'));
  assert.deepEqual(await readdir(join(work, 'site')), ['index.md']);
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );
});

test("a harness without routes of its own is served as tau's Agents and Runs", async t => {
  const {work} = await fixture(t);
  const service = await make(work, () => {}, new FakeSessions());
  const {
    routes: _routes,
    schema: _schema,
    services: _services,
    ...plain
  } = echoHarness().service;
  const definition = service.backend.definition({
    ...echoHarness(),
    service: plain,
  });
  assert.deepEqual(
    definition.services.map(service =>
      typeof service === 'string' ? service : service.typeName,
    ),
    [Agents.typeName, Runs.typeName],
  );
  assert.deepEqual(
    definition.schema.file.map(file => file.name),
    descriptors().file.map(file => file.name),
  );
});
