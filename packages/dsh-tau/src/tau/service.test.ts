import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {
  type Call,
  type CallFile,
  type CallPaths,
  checkInputs,
  kindAt,
  type Outcome as Result,
  type Report,
  resolveCall,
  type Targets,
} from '@sleepymug/arun';
import {readContents} from '@sleepymug/arun/transfer';
import {encodeCall, packCall, unpackResult} from '@sleepymug/arun/wire-tar';
import {
  checkTauCall,
  describeTau,
  loadTau,
  packTau,
} from '@sleepymug/tau/format';
import {Fleet} from '@sleepymug/fleet';
import {DEFAULT_IMAGE} from '@sleepymug/fleet-protocol/layout';
import {
  DockerDriver,
  fleetPaths,
  FleetGateway,
  MemoryUsers,
  serve,
  systemPlatform as fleetPlatform,
  type User,
} from '@sleepymug/fleet-gateway/gateway';
import {systemPlatform} from '../platform.ts';
import {abortable} from '../util/abort.ts';
import type {FleetPort, RunBox, Started} from './ports.ts';
import {HOST, Registry, type Caller} from './registry.ts';
import {BOX_ENV, TauRuns} from './runs.ts';
import {FakeFleet} from './fake-fleet.test.util.ts';
import {fleetOf} from './fleet.ts';
import {
  ARCHIVE_GRACE_MS,
  TauService,
  TRACE_FORMAT,
  type RunStatus,
  type Sessions,
} from './service.ts';
import {tauService} from './tau-service.ts';
import {PRIMERS, textOf} from '../primers/primers.ts';

/** A time past every run's archive grace. */
const LATER = new Date(8.64e15);
const run = promisify(execFile);

const PROMPT =
  'Add ${notes} to ${site} in a ${style} style, then write ${report} and fill ${pages}. You are ${self}.\n';
const EXPANDED =
  'Add /tau/in/notes.md to /tau/workspace/site in a terse style, then write /tau/out/report.md and fill /tau/out/pages. You are /tau/self.\n';

/**
 * A folder with a tau that takes a file of each mode, and the caller's files
 * for it.
 */
async function fixture(t: {after(fn: () => Promise<void>): void}): Promise<{
  work: string;
  tauDir: string;
  call: Call;
}> {
  const work = await mkdtemp(join(tmpdir(), 'dsh-tau-test-'));
  t.after(() => rm(work, {recursive: true, force: true}));
  const tauDir = join(work, 'tau');
  await mkdir(tauDir);
  await writeFile(join(tauDir, 'PROMPT.md'), PROMPT);
  await writeFile(
    join(tauDir, 'tau.json'),
    JSON.stringify({
      files: {
        notes: {kind: 'file', mode: 'in', description: 'What to add.'},
        site: {kind: 'dir', mode: 'replace', description: 'The pages.'},
        report: {kind: 'file', mode: 'out', description: 'What changed.'},
        pages: {kind: 'dir', mode: 'out', description: 'New pages.'},
      },
      args: {
        type: 'object',
        properties: {style: {type: 'string', description: 'How to write.'}},
        required: ['style'],
      },
    }),
  );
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
    args: {style: 'terse'},
  };
  return {work, tauDir, call};
}

/**
 * What the agent leaves in the box, by path: a file's text, or null for a
 * folder. By default, what the fixture's tau declares at the places of its
 * `out` and `replace` files.
 */
type Left = Record<string, string | null>;

const LEFT: Left = {
  '/tau/workspace/site': null,
  '/tau/workspace/site/index.md': '# Home\n\nbuy milk\n',
  '/tau/workspace/site/milk.md': '# Milk\n',
  '/tau/out/report.md': 'Added milk.\n',
  '/tau/out/pages': null,
  '/tau/out/pages/a.md': 'A\n',
};

/**
 * The tau backend on runs in `work`, with the runs at hand, its boxes the fake
 * gateway's, or `fleet`.
 */
function make(
  work: string,
  log: (message: string) => void,
  sessions: Sessions,
  fleet: FleetPort = new FakeFleet(work, LEFT),
): TauService & {tauRuns: TauRuns} {
  const platform = systemPlatform(log);
  const runs = new TauRuns({
    registry: new Registry(join(work, 'taus')),
    fleet,
    platform,
  });
  return Object.assign(new TauService({runs, sessions, platform}), {
    tauRuns: runs,
  });
}

/**
 * A run of the TAU at `tauDir` for `call`, packed in `cwd`, as tau's client
 * packs it for its rpc adaptor: the TAU's archive and the call's, with what the
 * submit says of it, and where the caller has its outputs.
 */
function callOf(
  tauDir: string,
  call: Call,
  cwd: string,
): {
  about: {title: string; project: string};
  tau: AsyncIterable<Uint8Array>;
  archive: AsyncIterable<Uint8Array>;
  targets: Targets;
} {
  const tau = loadTau(tauDir);
  const agent = describeTau(tau);
  const resolved = resolveCall(agent, call, cwd);
  checkTauCall(resolved);
  checkInputs(resolved);
  const files: Record<string, CallFile> = {};
  const inputs: Record<string, CallPaths> = {};
  const targets: Record<string, string> = {};
  for (const [name, file] of Object.entries(resolved.files)) {
    const from = resolved.paths[name] as CallPaths;
    if (file.mode !== 'in') targets[name] = from as string;
    if (file.mode === 'out') {
      files[name] = file;
      continue;
    }
    files[name] = {
      ...file,
      kind: typeof from === 'string' ? kindAt(from) : 'dir',
    };
    inputs[name] = from;
  }
  return {
    about: {title: agent.name, project: cwd},
    tau: packTau(tau),
    archive: packCall({
      agent: agent.name,
      envelope: {files, args: resolved.args},
      inputs,
    }),
    targets,
  };
}

/**
 * Where the caller of each run started here has its outputs, by its session.
 */
const deliveries = new Map<string, Targets>();

/**
 * Submit a run of the tau at `tauDir` for `call`, packed in `cwd`, as a caller
 * does.
 */
async function startIn(
  service: TauService,
  caller: Caller,
  tauDir: string,
  call: Call,
  cwd: string,
): Promise<Started> {
  const {about, tau, archive, targets} = callOf(tauDir, call, cwd);
  const started = await service.submit(caller, about, tau, archive);
  deliveries.set(started.sessionId, targets);
  return started;
}

/** Set up a run's box for the tau at `tauDir` for `call`, packed in `cwd`. */
async function create(
  service: {tauRuns: TauRuns},
  tauDir: string,
  call: Call,
  cwd: string,
): Promise<Started> {
  const {about, tau, archive, targets} = callOf(tauDir, call, cwd);
  const started = await service.tauRuns.create(tau, archive, about);
  deliveries.set(started.sessionId, targets);
  return started;
}

/** How a run ended, as a report has it. */
function resultOf({ok, text, failure}: Report): Result {
  return failure === undefined ? {ok, text} : {ok, text, failure};
}

/**
 * Put a run's result at its caller's paths, as tau's rpc adaptor does, and give
 * back how it ended.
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
  service: TauService,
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
async function listed(
  service: TauService,
  sessionId: string,
): Promise<RunStatus> {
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

/**
 * dsh's sessions, as a record of what is done with them, with the call
 * `failing` names failing once. A session's agent is at work until the test
 * ends it, with {@link end}.
 */
class FakeSessions implements Sessions {
  readonly calls: string[] = [];
  failing: string | undefined;
  private readonly ends = new Map<string, PromiseWithResolvers<Result>>();

  create(sessionId: string, project: string, title: string): Promise<void> {
    return this.record('create', `create ${sessionId} ${project} ${title}`);
  }

  prompt(sessionId: string, requestId: string, text: string): Promise<void> {
    return this.record('prompt', `prompt ${sessionId} ${requestId} ${text}`);
  }

  archive(sessionId: string): Promise<void> {
    return this.record('archive', `archive ${sessionId}`);
  }

  settled(sessionId: string, signal: AbortSignal): Promise<Result> {
    return abortable(this.ending(sessionId).promise, signal);
  }

  history(sessionId: string): Promise<unknown[]> {
    return Promise.resolve([
      {type: 'user/message', sessionId},
      {type: 'turn/end', sessionId},
    ]);
  }

  /** End a session's agent's work, as it ended. */
  end(sessionId: string, result: Result): void {
    this.ending(sessionId).resolve(result);
  }

  private ending(sessionId: string): PromiseWithResolvers<Result> {
    let ending = this.ends.get(sessionId);
    if (ending === undefined) {
      this.ends.set(sessionId, (ending = Promise.withResolvers()));
    }
    return ending;
  }

  private async record(verb: string, call: string): Promise<void> {
    this.calls.push(call);
    if (verb !== this.failing) return;
    this.failing = undefined;
    throw new Error(`${verb} failed`);
  }
}

test("setting up a run's box makes it with the gateway, with every plain service registered, lays it out from the TAU and the call, and registers the session", async t => {
  const {work, tauDir, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  fleet.registered = [
    {name: 'notes', plain: true},
    {name: 'dsh-tau', plain: false},
  ];
  const logged: string[] = [];
  const service = make(
    work,
    message => {
      logged.push(message);
    },
    new FakeSessions(),
    fleet,
  );

  const created = await create(service, tauDir, call, work);
  const project = await realpath(work);
  assert.match(created.sessionId, /^session-[0-9a-f-]{36}$/u);
  assert.match(created.box, /^box-[0-9a-f]{16}$/u);
  assert.equal(created.prompt, EXPANDED);
  assert.deepEqual(fleet.calls, [`create ${created.box}`, 'start', 'put /']);
  // Made for the session, with its run's context, and with every plain service
  // registered now, the agents a box reaches through the gateway's tau alone.
  assert.deepEqual(fleet.made.get(created.box)?.spec, {
    labels: {'dsh.session': created.sessionId, 'tau.title': 'tau'},
    env: BOX_ENV,
    services: ['notes'],
  });
  assert.deepEqual(BOX_ENV, {TAU_CONTEXT: '/tau/context.json'});
  // Laid out here, and put in the box as one tree: everything where the box has
  // it.
  const root = fleet.root(created.box);
  assert.equal(
    await readFile(join(root, 'tau/in/notes.md'), 'utf8'),
    'buy milk\n',
  );
  assert.equal(
    await readFile(join(root, 'tau/workspace/site/index.md'), 'utf8'),
    '# Home\n',
  );
  assert.equal(
    await readFile(join(root, 'tau/self/PROMPT.md'), 'utf8'),
    PROMPT,
  );
  // tau's primers, each followed by dsh-tau's addition.
  for (const primer of PRIMERS) {
    assert.equal(
      await readFile(join(root, primer.box), 'utf8'),
      textOf(primer),
    );
  }
  assert.deepEqual(await readdir(join(root, 'tau/out')), ['pages']);
  assert.deepEqual(
    JSON.parse(await readFile(join(root, 'tau/context.json'), 'utf8')),
    {
      self: '/tau/self',
      files: {
        notes: '/tau/in/notes.md',
        site: '/tau/workspace/site',
        report: '/tau/out/report.md',
        pages: '/tau/out/pages',
      },
      args: {style: 'terse'},
    },
  );
  // The TAU and the call are kept; the TAU read from its archive, and the
  // layout, here are gone.
  assert.deepEqual(await readdir(join(work, 'taus', created.sessionId)), [
    'call.tar',
    'tau.tar',
  ]);

  const entry = await new Registry(join(work, 'taus')).get(created.sessionId);
  assert.equal(entry.box, created.box);
  assert.equal(entry.title, 'tau');
  assert.equal(entry.project, project);
  assert.equal(entry.prompt, EXPANDED);
  assert.match(entry.promptRequestId, /^[0-9a-f-]{36}$/u);
  assert.equal(entry.promptedAt, undefined);
  assert.deepEqual(entry.skills, []);
  assert.deepEqual(entry.files, {
    notes: {
      mode: 'in',
      kind: 'file',
      base: 'notes.md',
      description: 'What to add.',
      place: '/tau/in/notes.md',
    },
    site: {
      mode: 'replace',
      kind: 'dir',
      base: 'site',
      description: 'The pages.',
      place: '/tau/workspace/site',
    },
    report: {
      mode: 'out',
      kind: 'file',
      base: 'report.md',
      description: 'What changed.',
      place: '/tau/out/report.md',
    },
    pages: {
      mode: 'out',
      kind: 'dir',
      base: 'pages',
      description: 'New pages.',
      place: '/tau/out/pages',
    },
  });
  assert.equal(entry.cwd, '/tau/workspace');
  assert.equal(service.tauRuns.sessionOfBox(created.box), created.sessionId);
  assert.equal(service.tauRuns.sessionOfBox('box-ffffffffffffffff'), undefined);
  assert.match(
    logged.join('\n'),
    new RegExp(`created ${created.sessionId} in ${created.box}`, 'u'),
  );
});

/** The bytes of an archive. */
async function bytesOf(archive: AsyncIterable<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of archive) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function* once(bytes: Uint8Array): AsyncGenerator<Uint8Array> {
  yield bytes;
}

test("a tau that asks dsh-tau for an image has its box made from it, and made again from it, in place of the runs' image", async t => {
  const {work, tauDir, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  const runs = new TauRuns({
    registry: new Registry(join(work, 'taus')),
    fleet,
    platform: systemPlatform(() => {}),
    image: 'node',
  });
  const plain = await create({tauRuns: runs}, tauDir, call, work);
  assert.equal(fleet.made.get(plain.box)?.spec.image, 'node');

  const metadata = JSON.parse(
    await readFile(join(tauDir, 'tau.json'), 'utf8'),
  ) as object;
  await writeFile(
    join(tauDir, 'tau.json'),
    JSON.stringify({
      ...metadata,
      backends: {'dsh-tau': {image: 'python'}, other: {image: 'ignored'}},
    }),
  );
  const {sessionId, box} = await create({tauRuns: runs}, tauDir, call, work);
  assert.equal(fleet.made.get(box)?.spec.image, 'python');
  // Set up again from the call, its box gone.
  await runs.stop(sessionId);
  fleet.lose(box);
  const again = await runs.boxFor(sessionId);
  assert.notEqual(again?.id, box);
  assert.equal(fleet.made.get(again?.id ?? '')?.spec.image, 'python');
});

test('submit refuses a TAU or a call that breaks the spec, or a call that does not fit the TAU, before it makes a box', async t => {
  const {work, tauDir, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, new FakeSessions(), boxes);
  const about = {title: 'tau', project: work};
  const tau = await bytesOf(packTau(loadTau(tauDir)));
  const whole = await bytesOf(callOf(tauDir, call, work).archive);
  await assert.rejects(
    service.submit(HOST, about, once(tau), once(whole.subarray(0, 1024))),
    /\[invalid_argument\] the call breaks the spec: /u,
  );
  const unfit = encodeCall(
    {files: {}, args: {style: 'terse'}},
    readContents([]),
  );
  await assert.rejects(
    service.submit(HOST, about, once(tau), unfit),
    /\[invalid_argument\] dsh-tau: the call does not fit the agent tau:\n {2}no file notes, site, report, pages, which the agent declares$/u,
  );
  // A TAU's problems name it by the run's agent.
  await mkdir(join(work, 'empty'));
  await assert.rejects(
    service.submit(
      HOST,
      {...about, title: 'mine'},
      packTau({dir: join(work, 'empty'), exclude: []}),
      encodeCall({files: {}, args: {}}, readContents([])),
    ),
    /\[invalid_argument\] the TAU mine: not a TAU \(no PROMPT\.md\)$/u,
  );
  // A TAU whose links lead out of it breaks the spec.
  await symlink('/etc/passwd', join(tauDir, 'leak.md'));
  await assert.rejects(
    service.submit(
      HOST,
      about,
      packTau({dir: tauDir, exclude: []}),
      encodeCall({files: {}, args: {}}, readContents([])),
    ),
    /the TAU breaks the spec: tau\/leak\.md: leads to the absolute path \/etc\/passwd/u,
  );
  await assert.rejects(
    service.submit(HOST, {...about, project: 'here'}, once(tau), once(whole)),
    /names its project, an absolute path/u,
  );
  assert.deepEqual(boxes.calls, []);
  assert.deepEqual(await readdir(join(work, 'taus')), []);
});

test('a set-up that fails removes its box and registers nothing', async t => {
  const {work, tauDir, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  boxes.failing = 'put';
  const service = make(work, () => {}, new FakeSessions(), boxes);
  await assert.rejects(
    startIn(service, HOST, tauDir, call, work),
    /put failed/u,
  );
  assert.equal(boxes.calls.at(-1), 'remove');
  assert.equal(boxes.made.size, 0);
  assert.deepEqual(await readdir(join(work, 'taus')), []);
});

test("a run starts its box, makes the dsh session in the caller's folder with the prompt, and ends once its agent is done", async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  const {promptRequestId, project} = await new Registry(join(work, 'taus')).get(
    sessionId,
  );
  assert.deepEqual(boxes.calls, [
    `create ${(await new Registry(join(work, 'taus')).get(sessionId)).box}`,
    'start',
    'put /',
  ]);
  assert.deepEqual(sessions.calls, [
    `create ${sessionId} ${project} tau`,
    `prompt ${sessionId} ${promptRequestId} ${EXPANDED}`,
  ]);
  assert.notEqual(
    (await new Registry(join(work, 'taus')).get(sessionId)).promptedAt,
    undefined,
  );
  assert.deepEqual(
    {...(await listed(service, sessionId)), createdAt: ''},
    {
      sessionId,
      title: 'tau',
      project,
      prompt: EXPANDED,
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
  const later = make(work, () => {}, new FakeSessions(), boxes);
  // As tau-runs loads them, before the service.
  await later.tauRuns.load();
  await later.load();
  assert.deepEqual(await finish(later, HOST, sessionId), {
    ok: true,
    text: 'Done.',
  });
});

test('a run that succeeded gives back what its agent left, got back from its box, for its caller to put at its paths', async t => {
  const {work, tauDir, call} = await fixture(t);
  await writeFile(join(work, 'site', 'kept.md'), 'kept\n');
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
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
      'get /tau/workspace/site',
      'get /tau/out/report.md',
      'get /tau/out/pages',
    ],
  );
  assert.deepEqual(await readdir(join(work, 'taus', sessionId)), [
    'call.tar',
    'result.tar',
    'tau.tar',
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
  assert.deepEqual(await readdir(join(work, 'taus', sessionId)), [
    'call.tar',
    'result.tar',
    'tau.tar',
  ]);
});

test("a run's trace, its session's events, is given back, ended or not, failed or not, to whoever reaches the run", async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = make(work, () => {}, sessions, new FakeFleet(work, LEFT));
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  const signal = new AbortController().signal;
  const trace = {
    format: TRACE_FORMAT,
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
    /no tau session/u,
  );
});

test('a run whose agent did not leave what its tau declares fails, and gives back nothing', async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  delete boxes.left['/tau/out/report.md'];
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  sessions.end(sessionId, completed('Done.'));
  const result = await finish(service, HOST, sessionId);
  assert.equal(result.ok, false);
  assert.equal(result.text, 'Done.');
  assert.match(
    result.failure ?? '',
    /^the run did not leave what the call asks:\n {2}report: \/tau\/out\/report\.md does not exist$/u,
  );
  assert.deepEqual(await readdir(join(work, 'out')), []);
  assert.deepEqual(await readdir(join(work, 'site')), ['index.md']);
});

test("what the agent left that does not fit the run fails the run, since the box is the agent's", async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const run = async (): Promise<Result> => {
    const {sessionId} = await startIn(service, HOST, tauDir, call, work);
    sessions.end(sessionId, completed('Done.'));
    return await finish(service, HOST, sessionId);
  };
  // A link that leads out of its file, which is packed as a link, never as what
  // it leads to.
  boxes.left = {...LEFT, '/tau/out/pages/leak': {link: '/etc/passwd'}};
  assert.match(
    (await run()).failure ?? '',
    /^the run did not leave what the call asks:\n {2}pages: \/tau\/out\/pages\/leak: leads to the absolute path \/etc\/passwd/u,
  );
  // A folder where the tau declares a file.
  boxes.left = {...LEFT, '/tau/out/report.md': null};
  assert.match(
    (await run()).failure ?? '',
    /report: \/tau\/out\/report\.md is not a file/u,
  );
  assert.deepEqual(await readdir(join(work, 'out')), []);
});

test('what a run that failed left is not packed, nor given back', async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  sessions.end(sessionId, {
    ok: false,
    text: '',
    failure: 'the run was cancelled',
  });
  assert.equal((await finish(service, HOST, sessionId)).ok, false);
  assert.deepEqual(
    boxes.calls.filter(call => call.startsWith('get')),
    [],
  );
  assert.deepEqual(await readdir(join(work, 'out')), []);
});

test('a run ends with why it failed, and is ended, not finished, until a finish gives that back', async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = make(work, () => {}, sessions, new FakeFleet(work, LEFT));
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  sessions.end(sessionId, {
    ok: false,
    text: 'Half',
    failure: 'the run failed: rate limited',
  });
  await service.close();
  const later = make(work, () => {}, sessions, new FakeFleet(work, LEFT));
  // As tau-runs loads them, before the service.
  await later.tauRuns.load();
  await later.load();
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
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = make(work, () => {}, sessions, new FakeFleet(work, LEFT));
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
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
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  sessions.failing = 'prompt';
  await assert.rejects(
    startIn(service, HOST, tauDir, call, work),
    /prompt failed/u,
  );
  assert.deepEqual(
    sessions.calls.map(call => call.split(' ')[0]),
    ['create', 'prompt', 'archive'],
  );
  assert.equal(boxes.calls.at(-1), 'remove');
  assert.deepEqual(await service.list(HOST), []);
});

/** Give the fixture's tau an init, `node ${self}/init.mts`. */
async function withInit(tauDir: string): Promise<void> {
  const json = JSON.parse(
    await readFile(join(tauDir, 'tau.json'), 'utf8'),
  ) as object;
  await writeFile(
    join(tauDir, 'tau.json'),
    JSON.stringify({...json, init: 'node ${self}/init.mts'}),
  );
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

test("a tau's init runs in the agent's working directory before the agent, its ${self} expanded, and exiting 0 does the run without it, its stdout the final text", async t => {
  const {work, tauDir, call} = await fixture(t);
  await withInit(tauDir);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  boxes.spawn = async (_params, write) => {
    write('stdout', 'Did it ');
    write('stdout', 'all.\n');
    write('stderr', 'noise\n');
    return {code: 0, signal: null};
  };
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  const {project} = await new Registry(join(work, 'taus')).get(sessionId);
  assert.deepEqual(await finish(service, HOST, sessionId), {
    ok: true,
    text: 'Did it all.\n',
  });
  assert.deepEqual(spawned(boxes), [
    {argv: ['sh', '-c', 'node /tau/self/init.mts'], cwd: '/tau/workspace'},
  ]);
  // The session is made, and never prompted.
  assert.deepEqual(sessions.calls, [`create ${sessionId} ${project} tau`]);
  assert.equal(boxes.calls.at(-1), 'stop');
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );

  // Without what the tau declares at its files, the run fails, as an agent's
  // does.
  boxes.left = {};
  const {sessionId: bare} = await startIn(service, HOST, tauDir, call, work);
  const failed = await finish(service, HOST, bare);
  assert.equal(failed.ok, false);
  assert.match(String(failed.failure), /did not leave what the call asks/u);
});

test("a tau's init exiting 100 has the agent run on the prompt as it is, and any other ending tells the agent it failed", async t => {
  const {work, tauDir, call} = await fixture(t);
  await withInit(tauDir);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const prompted = async (
    end: {code: number | null; signal: string | null},
    stdout: string,
    stderr: string,
  ): Promise<string> => {
    sessions.calls.length = 0;
    boxes.spawn = async (_params, write) => {
      if (stdout !== '') write('stdout', stdout);
      if (stderr !== '') write('stderr', stderr);
      return end;
    };
    const {sessionId} = await startIn(service, HOST, tauDir, call, work);
    const {promptRequestId} = await new Registry(join(work, 'taus')).get(
      sessionId,
    );
    const finishing = finish(service, HOST, sessionId);
    while (sessions.calls.length < 2) {
      await new Promise(resolve => setImmediate(resolve));
    }
    sessions.end(sessionId, completed('Done.'));
    assert.deepEqual(await finishing, {ok: true, text: 'Done.'});
    const prompt = sessions.calls[1] ?? '';
    assert.ok(
      prompt.startsWith(`prompt ${sessionId} ${promptRequestId} `),
      prompt,
    );
    return prompt.slice(`prompt ${sessionId} ${promptRequestId} `.length);
  };
  assert.equal(
    await prompted({code: 100, signal: null}, 'ignored\n', ''),
    EXPANDED,
  );
  assert.equal(
    await prompted(
      {code: 101, signal: null},
      'Looked up 2 notes.\n',
      'no ```site``` found',
    ),
    [
      EXPANDED.trimEnd(),
      '',
      '---',
      '',
      "This TAU's init, `node /tau/self/init.mts`, ran before you, and failed: it exited with 101. Do the task yourself, without it; what it left at your files' places is still there.",
      '',
      'Its stdout:',
      '',
      '```',
      'Looked up 2 notes.',
      '```',
      '',
      'Its stderr:',
      '',
      '````',
      'no ```site``` found',
      '````',
      '',
    ].join('\n'),
  );
  assert.match(
    await prompted({code: 1, signal: null}, '', 'Error: boom\n'),
    /failed: it exited with 1\. .*\n\nIts stdout: nothing\.\n\nIts stderr:\n\n```\nError: boom\n```\n$/u,
  );
  assert.match(
    await prompted({code: null, signal: 'SIGKILL'}, '', ''),
    /failed: it was killed by SIGKILL\./u,
  );
});

test('releasing a run while its init runs ends the init, and the run, without its agent', async t => {
  const {work, tauDir, call} = await fixture(t);
  await withInit(tauDir);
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
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  while (spawned(boxes).length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  await service.release(HOST, sessionId);
  assert.equal(cancelled, 1);
  assert.deepEqual(
    sessions.calls.map(call => call.split(' ')[0]),
    ['create', 'archive'],
  );
  await assert.rejects(service.status(HOST, sessionId), /no tau session/u);
  await service.close();
});

test("a host that stops while a run's init runs leaves the run to fail, unprompted, its init not run again, once a service started later watches it", async t => {
  const {work, tauDir, call} = await fixture(t);
  await withInit(tauDir);
  const boxes = new FakeFleet(work, LEFT);
  boxes.spawn = (_program, _write, signal) =>
    new Promise(resolve => {
      signal.addEventListener('abort', () => {
        resolve({code: null, signal: 'SIGTERM'});
      });
    });
  const sessions = new FakeSessions();
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  while (spawned(boxes).length === 0) {
    await new Promise(resolve => setImmediate(resolve));
  }
  await service.close();
  assert.equal(sessions.calls.length, 1);
  const laterBoxes = new FakeFleet(work, LEFT);
  const later = make(work, () => {}, new FakeSessions(), laterBoxes);
  // As tau-runs loads them, before the service.
  await later.tauRuns.load();
  await later.load();
  assert.deepEqual(await finish(later, HOST, sessionId), {
    ok: false,
    text: '',
    failure: "dsh stopped during the run's init",
  });
  assert.deepEqual(spawned(laterBoxes), []);
});

test("the runs loaded sweep what a dsh that died left: a session it was setting up, its box and folder, and a run's stray box, and nothing of another dsh's", async t => {
  const {work, tauDir, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, new FakeSessions(), boxes);
  const {sessionId, box} = await startIn(service, HOST, tauDir, call, work);
  await service.close();
  const spec = (session: string) => ({
    labels: {'dsh.session': session},
    env: {},
    services: [],
  });
  // A session whose box was made, its entry not yet written; and a box made to
  // set the run's up again, its entry not yet changed.
  const halfMade = 'session-22222222-2222-4222-8222-222222222222';
  await mkdir(join(work, 'taus', halfMade), {recursive: true});
  await writeFile(join(work, 'taus', halfMade, 'call.tar'), '');
  await boxes.create(spec(halfMade));
  await boxes.create(spec(sessionId));
  // Another dsh's, on the same gateway, and a box of no dsh's.
  const others = await boxes.create(
    spec('session-33333333-3333-4333-8333-333333333333'),
  );
  const bare = await boxes.create({labels: {}, env: {}, services: []});

  const later = make(work, () => {}, new FakeSessions(), boxes);
  await later.tauRuns.load();
  assert.deepEqual([...boxes.made.keys()].sort(), [box, others, bare].sort());
  assert.equal(
    await stat(join(work, 'taus', halfMade)).catch(() => undefined),
    undefined,
  );
  assert.equal(
    (await new Registry(join(work, 'taus')).get(sessionId)).box,
    box,
  );
});

test('a service started later watches the runs that had not ended, and fails one that never got its prompt', async t => {
  const {work, tauDir, call} = await fixture(t);
  const service = make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId: running} = await startIn(service, HOST, tauDir, call, work);
  // As a host that stopped between setting up the box and prompting the session
  // leaves it.
  const {sessionId: unprompted} = await create(service, tauDir, call, work);
  await service.close();

  // dsh closes a turn a stop cut short as interrupted.
  const sessions = new FakeSessions();
  sessions.end(running, {
    ok: false,
    text: '',
    failure: 'dsh stopped during the run',
  });
  const later = make(work, () => {}, sessions, new FakeFleet(work, LEFT));
  // As tau-runs loads them, before the service.
  await later.tauRuns.load();
  await later.load();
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
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId, box} = await startIn(service, HOST, tauDir, call, work);
  sessions.calls.length = 0;

  sessions.failing = 'archive';
  await assert.rejects(service.release(HOST, sessionId), /archive failed/u);
  assert.ok(boxes.made.has(box));
  await new Registry(join(work, 'taus')).get(sessionId);

  await service.release(HOST, sessionId);
  assert.ok(!boxes.made.has(box));
  assert.deepEqual(sessions.calls, [
    `archive ${sessionId}`,
    `archive ${sessionId}`,
  ]);
  // Its agent stops with the archive; nothing is recorded of a run that is
  // gone.
  sessions.end(sessionId, completed('Done.'));
  await assert.rejects(service.result(HOST, sessionId), /no tau session/u);
  await service.close();
  assert.deepEqual(await readdir(join(work, 'taus')), []);
});

/** A tau's session as the caller of the runs it starts from its box. */
function from(sessionId: string): Caller {
  return {kind: 'session', sessionId};
}

test("a tau's session submits a run from its box as the host does, in its own project, and the host in the project it names", async t => {
  const {work, tauDir, call} = await fixture(t);
  const service = make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId: parent} = await startIn(service, HOST, tauDir, call, work);
  const elsewhere = await mkdtemp(join(tmpdir(), 'tau-elsewhere-'));
  t.after(() => rm(elsewhere, {recursive: true, force: true}));
  // What a session names as its project is not its runs'.
  const {about, tau, archive} = callOf(tauDir, call, work);
  const {sessionId: child, prompt} = await service.submit(
    from(parent),
    {...about, project: elsewhere},
    tau,
    archive,
  );
  assert.equal(prompt, EXPANDED);
  const entry = await new Registry(join(work, 'taus')).get(child);
  assert.deepEqual(entry.caller, from(parent));
  assert.equal(entry.project, await realpath(work));
  assert.equal((await listed(service, child)).parent, parent);
  // The host names its project.
  const again = callOf(tauDir, call, work);
  await assert.rejects(
    service.submit(HOST, {title: 'tau'}, again.tau, again.archive),
    /names its project, an absolute path/u,
  );
});

test("a tau's session reaches only the runs it started, and the host every run", async t => {
  const {work, tauDir, call} = await fixture(t);
  const service = make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId: parent} = await startIn(service, HOST, tauDir, call, work);
  const {sessionId: other} = await startIn(service, HOST, tauDir, call, work);
  const {sessionId: child} = await startIn(
    service,
    from(parent),
    tauDir,
    call,
    work,
  );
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
    await assert.rejects(
      reach,
      new RegExp(`no tau session (${child}|${parent})`, 'u'),
    );
  }
  assert.equal((await service.status(from(parent), child)).state, 'running');
});

test("a run's end releases the runs it started and did not finish, and its release every run it started", async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId: parent} = await startIn(service, HOST, tauDir, call, work);
  const {sessionId: finished} = await startIn(
    service,
    from(parent),
    tauDir,
    call,
    work,
  );
  const {sessionId: running} = await startIn(
    service,
    from(parent),
    tauDir,
    call,
    work,
  );
  const {sessionId: grandchild} = await startIn(
    service,
    from(running),
    tauDir,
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

test("a tau session's box is started for its files and processes once, and again after a stop", async t => {
  const {work, tauDir, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, new FakeSessions(), boxes);
  const {sessionId, box} = await create(service, tauDir, call, work);
  await boxes.box(box).stop();
  boxes.calls.length = 0;

  assert.equal(
    await service.tauRuns.boxFor(
      'session-00000000-0000-4000-8000-000000000000',
    ),
    undefined,
  );
  assert.equal(await service.tauRuns.boxFor('not-a-tau-session'), undefined);
  const [first, second] = await Promise.all([
    service.tauRuns.boxFor(sessionId),
    service.tauRuns.boxFor(sessionId),
  ]);
  assert.equal(first?.id, box);
  assert.equal(second?.id, box);
  await service.tauRuns.stop(sessionId);
  assert.equal((await service.tauRuns.boxFor(sessionId))?.id, box);
  assert.deepEqual(boxes.calls, ['start', 'stop', 'start']);
  // Closing leaves the boxes to the gateway, which stops each once it is idle.
  void service.tauRuns.close();
  assert.deepEqual(boxes.calls, ['start', 'stop', 'start']);

  // As after a restart: the registry says which sessions are a tau's, and which
  // their boxes are.
  const later = make(work, () => {}, new FakeSessions(), boxes);
  assert.equal(later.tauRuns.isTau(sessionId), false);
  await later.tauRuns.load();
  assert.equal(later.tauRuns.isTau(sessionId), true);
  assert.equal(later.tauRuns.sessionOfBox(box), sessionId);
  await later.release(HOST, sessionId);
  assert.equal(later.tauRuns.isTau(sessionId), false);
  assert.equal(await later.tauRuns.boxFor(sessionId), undefined);
  assert.equal(boxes.made.has(box), false);
});

test("archiving a run's session removes its box once the run ended, keeping the run, and unarchiving has it set up again from the call", async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId, box} = await startIn(service, HOST, tauDir, call, work);
  const archiving = service.followArchive(new Set([sessionId]));
  // Its box packs the run's result as the run ends, so it stays until then.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(boxes.made.has(box), true);
  sessions.end(sessionId, completed('Done.'));
  await archiving;
  assert.equal(boxes.made.has(box), false);
  await assert.rejects(service.tauRuns.boxFor(sessionId), /is archived/u);
  // The run is kept: its caller finishes it as before.
  assert.deepEqual(await finish(service, HOST, sessionId), {
    ok: true,
    text: 'Done.',
  });
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );
  assert.equal(
    (await new Registry(join(work, 'taus')).get(sessionId)).resetAt,
    undefined,
  );

  await service.followArchive(new Set());
  boxes.calls.length = 0;
  const again = await service.tauRuns.boxFor(sessionId);
  assert.notEqual(again?.id, box);
  assert.equal(
    (await new Registry(join(work, 'taus')).get(sessionId)).box,
    again?.id,
  );
  assert.equal(service.tauRuns.sessionOfBox(again?.id ?? ''), sessionId);
  assert.deepEqual(
    boxes.calls.map(call => call.split(' ')[0]),
    ['create', 'start', 'put'],
  );
  // As the run began: what the agent left is gone.
  const rebuilt = again?.id ?? '';
  assert.equal(
    await readFile(join(boxes.root(rebuilt), 'tau', 'in', 'notes.md'), 'utf8'),
    'buy milk\n',
  );
  assert.deepEqual(
    await readdir(join(boxes.root(rebuilt), 'tau', 'workspace', 'site')),
    ['index.md'],
  );
  assert.notEqual(
    (await new Registry(join(work, 'taus')).get(sessionId)).resetAt,
    undefined,
  );
  boxes.calls.length = 0;
  await service.tauRuns.boxFor(sessionId);
  assert.deepEqual(boxes.calls, []);

  // And so with a box removed by other means, which the gateway says is gone.
  const {resetAt} = await new Registry(join(work, 'taus')).get(sessionId);
  await service.tauRuns.stop(sessionId);
  boxes.lose(rebuilt);
  boxes.calls.length = 0;
  const third = await service.tauRuns.boxFor(sessionId);
  assert.equal(boxes.calls[0], `create ${String(third?.id)}`);
  assert.notEqual(
    (await new Registry(join(work, 'taus')).get(sessionId)).resetAt,
    resetAt,
  );
});

test('archiving a session removes the boxes of the runs it started, and of theirs, and of no other', async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  // A run, a run it started, which started another.
  const root = await startIn(service, HOST, tauDir, call, work);
  const caller = root.sessionId;
  const child = await startIn(service, from(caller), tauDir, call, work);
  const grandchild = await startIn(
    service,
    from(child.sessionId),
    tauDir,
    call,
    work,
  );
  const other = await startIn(service, HOST, tauDir, call, work);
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
    (await service.tauRuns.boxFor(grandchild.sessionId))?.id,
    undefined,
  );
});

test("a run's end stops its box at once, unless something occupies it, and then as soon as nothing does", async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  const process = await service.tauRuns.hold(sessionId, {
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
  const {work, tauDir, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const {sessionId, box} = await create(
    make(work, () => {}, new FakeSessions(), boxes),
    tauDir,
    call,
    work,
  );
  boxes.lose(box);
  // As after a restart.
  const service = make(work, () => {}, new FakeSessions(), boxes);
  await service.tauRuns.load();
  await service.release(HOST, sessionId);
  await assert.rejects(service.status(HOST, sessionId), /no tau session/u);
});

test("a tau session's project, where dsh runs its work, is /tau/workspace in its box", async t => {
  const {work, tauDir, call} = await fixture(t);
  const service = make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  const {sessionId} = await create(service, tauDir, call, work);
  const project = await realpath(work);
  const {boxPath} = service.tauRuns;
  assert.equal(
    boxPath.call(service.tauRuns, sessionId, project),
    '/tau/workspace',
  );
  assert.equal(
    boxPath.call(service.tauRuns, sessionId, `${project}/site/index.md`),
    '/tau/workspace/site/index.md',
  );
  assert.equal(
    boxPath.call(service.tauRuns, sessionId, `${project}-other/a`),
    `${project}-other/a`,
  );
  assert.equal(
    boxPath.call(service.tauRuns, sessionId, '/tau/out/report.md'),
    '/tau/out/report.md',
  );
  assert.equal(
    boxPath.call(service.tauRuns, 'not-a-tau-session', project),
    project,
  );
  // As after a restart: the registry gives each session's project.
  const later = make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  await later.tauRuns.load();
  assert.equal(later.tauRuns.boxPath(sessionId, project), '/tau/workspace');
});

test('only ids of the form the service mints name sessions', async t => {
  const {work} = await fixture(t);
  const service = make(
    work,
    () => {},
    new FakeSessions(),
    new FakeFleet(work, LEFT),
  );
  for (const id of ['../../etc/passwd', 'session-1', '']) {
    await assert.rejects(
      service.status(HOST, id),
      new RegExp(`no tau session ${id.replaceAll('.', '\\.')}`, 'u'),
    );
  }
});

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
 * its one user the admin {@link ADMIN}, in memory, with dsh-tau's service
 * served, a TAU runner, as dsh-tau serves it, its calls served by whichever
 * backend `served` names.
 */
async function realFleet(
  t: {after(fn: () => Promise<void>): void},
  work: string,
  served: () => TauService & {tauRuns: TauRuns},
): Promise<FleetPort> {
  const paths = fleetPaths(join(work, 'fleet'));
  const platform = fleetPlatform(() => {});
  const gateway = await FleetGateway.open({
    paths,
    driver: new DockerDriver({gatewayDir: paths.gatewayDir}),
    platform,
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
  await client.serve(
    tauService(
      box => served().tauRuns.sessionOfBox(box),
      caller => served().backendFor(caller),
    ),
  );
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
  "a real box places a call's files and the tau, and packs what its agent left",
  {skip: await absent(IMAGE)},
  async t => {
    const {work, tauDir, call} = await fixture(t);
    let service: (TauService & {tauRuns: TauRuns}) | undefined;
    const fleet = await realFleet(
      t,
      work,
      () => service as TauService & {tauRuns: TauRuns},
    );
    service = make(work, () => {}, new FakeSessions(), fleet);
    const {sessionId, box, prompt} = await create(service, tauDir, call, work);
    try {
      assert.equal(prompt, EXPANDED);
      await service.tauRuns.start(sessionId);
      const started = await service.tauRuns.boxFor(sessionId);
      const exec = async (
        script: string,
      ): Promise<{code: number | null; stdout: string; stderr: string}> => {
        const {exit, stdout, stderr} = await (started as RunBox).api.exec({
          program: {argv: ['sh', '-c', script]},
        });
        return {
          code: exit?.code ?? null,
          stdout: Buffer.from(stdout).toString(),
          stderr: Buffer.from(stderr).toString(),
        };
      };
      const found = await exec(
        'find /tau -path /tau/self/node_modules -prune -o -not -type d -print',
      );
      assert.deepEqual(found.stdout.trim().split('\n').sort(), [
        '/tau/TAU.md',
        '/tau/TAU_DEV.md',
        '/tau/context.json',
        '/tau/in/notes.md',
        '/tau/self/PROMPT.md',
        '/tau/self/tau.json',
        '/tau/workspace/site/index.md',
      ]);
      // Its run's context, which TAU_CONTEXT names for every process.
      assert.deepEqual(JSON.parse((await exec('cat "$TAU_CONTEXT"')).stdout), {
        self: '/tau/self',
        files: {
          notes: '/tau/in/notes.md',
          site: '/tau/workspace/site',
          report: '/tau/out/report.md',
          pages: '/tau/out/pages',
        },
        args: {style: 'terse'},
      });
      // The command of the gateway's service tau is there, for the agent to run
      // TAUs.
      assert.match((await exec('tau --help')).stdout, /^usage: tau agents/u);
      assert.equal((await exec('echo "$TAU_ADAPTOR"')).stdout.trim(), 'fleet');
      assert.equal((await exec('cat /tau/in/notes.md')).stdout, 'buy milk\n');
      assert.equal((await exec('test -d /tau/out/pages')).code, 0);
      // The caller's folder, where dsh runs the session's work, is
      // /tau/workspace in the box, and not there at its own path.
      assert.notEqual((await exec(`test -e ${await realpath(work)}`)).code, 0);

      // A link that leads out of its file fails the run, in the box.
      const ok = async (script: string): Promise<void> => {
        assert.equal((await exec(script)).code, 0);
      };
      await ok(
        'echo Added. > /tau/out/report.md && echo A > /tau/out/pages/a.md && ln -s /etc/passwd /tau/out/pages/leak',
      );
      const leaked = await service.tauRuns.pack(sessionId, {
        ok: true,
        text: 'Done.',
      });
      assert.match(
        leaked.failure ?? '',
        /^the run did not leave what the call asks:\n {2}pages: \/tau\/out\/pages\/leak: leads to the absolute path \/etc\/passwd/u,
      );
      // What the agent leaves is got back from the box, packed and checked
      // here, and put at the caller's paths by the caller.
      await ok(
        'rm /tau/out/pages/leak && ln -s a.md /tau/out/pages/latest && echo more >> /tau/workspace/site/index.md',
      );
      assert.deepEqual(
        await service.tauRuns.pack(sessionId, {ok: true, text: 'Done.'}),
        {ok: true, text: 'Done.'},
      );
      assert.deepEqual(
        await deliver(sessionId, await service.tauRuns.result(sessionId)),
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
      assert.equal(
        await readFile(join(work, 'notes.md'), 'utf8'),
        'buy milk\n',
      );
    } finally {
      await service.release(HOST, sessionId);
      // The reaper archives the released run's session, removing its box.
      await service.reap(LATER);
    }
    await assert.rejects(
      run('docker', ['container', 'inspect', box]),
      /No such container/u,
    );
  },
);

test(
  "a real box runs a tau's init in the agent's working directory, which reads the run's context, and a run of a tau from the box reaches the backend as the box's run's",
  {skip: await absent(IMAGE)},
  async t => {
    const {work, tauDir, call} = await fixture(t);
    await withInit(tauDir);
    await writeFile(
      join(tauDir, 'init.mts'),
      [
        'import { mkdirSync, readFileSync, writeFileSync } from "node:fs"',
        'const twice = (text: string): string => `${text}, ${text}`',
        'const { files, args } = JSON.parse(readFileSync(process.env.TAU_CONTEXT as string, "utf8"))',
        'writeFileSync(files.report, `${twice(args.style)}\\n`)',
        'mkdirSync(files.pages, { recursive: true })',
        'console.log(`${twice("done")} in ${process.cwd()}`)',
      ].join('\n'),
    );
    const sessions = new FakeSessions();
    let service: (TauService & {tauRuns: TauRuns}) | undefined;
    const fleet = await realFleet(
      t,
      work,
      () => service as TauService & {tauRuns: TauRuns},
    );
    service = make(work, () => {}, sessions, fleet);
    const {sessionId, box} = await startIn(service, HOST, tauDir, call, work);
    try {
      assert.deepEqual(await finish(service, HOST, sessionId), {
        ok: true,
        text: 'done, done in /tau/workspace\n',
      });
      assert.equal(
        await readFile(join(work, 'out', 'report.md'), 'utf8'),
        'terse, terse\n',
      );
      assert.equal(sessions.calls.length, 1);
      // The box's tau command reaches the runner, through the gateway's service
      // tau, as this run's session, whose child its run is, its id the
      // runner's.
      const held = (await service.tauRuns.boxFor(sessionId)) as RunBox;
      const started = await held.api.exec({
        program: {
          argv: [
            'sh',
            '-c',
            'mkdir -p /tmp/child && echo Hi. > /tmp/child/PROMPT.md && cd /tmp && tau start ./child',
          ],
        },
      });
      assert.equal(Buffer.from(started.stderr).toString(), '');
      const child = Buffer.from(started.stdout)
        .toString()
        .trim()
        .slice('fleet:dsh-tau/'.length);
      assert.deepEqual(
        (await service.list(from(sessionId))).map(status => [
          status.sessionId,
          status.parent,
          status.title,
        ]),
        [[child, sessionId, 'child']],
      );
      await service.release(HOST, child);
    } finally {
      await service.release(HOST, sessionId);
      // The reaper archives the released run's session, removing its box.
      await service.reap(LATER);
    }
    await assert.rejects(
      run('docker', ['container', 'inspect', box]),
      /No such container/u,
    );
  },
);

/** A time `ms` after `at`, an ISO time. */
function after(at: string, ms: number): Date {
  return new Date(Date.parse(at) + ms);
}

test('releasing a run that ended hides it from its callers, and keeps its session and box until the reaper archives the session, after its archive grace, and forgets the run', async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  sessions.end(sessionId, completed('Done.'));
  await finish(service, HOST, sessionId);
  await service.release(HOST, sessionId);
  await assert.rejects(service.status(HOST, sessionId), /no tau session/u);
  assert.deepEqual(await service.list(HOST), []);
  assert.ok(service.tauRuns.isTau(sessionId));
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));

  const {ended} = await service.tauRuns.entry(sessionId);
  assert.ok(ended !== undefined);
  await service.reap(after(ended.at, ARCHIVE_GRACE_MS - 1));
  assert.ok(service.tauRuns.isTau(sessionId));
  await service.reap(after(ended.at, ARCHIVE_GRACE_MS));
  assert.equal(sessions.calls.at(-1), `archive ${sessionId}`);
  assert.equal(boxes.calls.at(-1), 'remove');
  assert.ok(!service.tauRuns.isTau(sessionId));
  await service.close();
});

test("the reaper leaves a session whose box something occupies, and its archive grace starts again from the box's last use", async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = make(work, () => {}, sessions);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  sessions.end(sessionId, completed('Done.'));
  await finish(service, HOST, sessionId);
  const held = await service.tauRuns.hold(sessionId, {
    kind: 'terminal',
    id: 'shell',
  });
  await service.reap(LATER);
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));

  held?.release();
  let usedAt: string | undefined;
  while (usedAt === undefined) {
    await new Promise(resolve => setImmediate(resolve));
    ({usedAt} = await service.tauRuns.entry(sessionId));
  }
  await service.reap(after(usedAt, ARCHIVE_GRACE_MS - 1));
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));
  await service.reap(after(usedAt, ARCHIVE_GRACE_MS));
  assert.equal(sessions.calls.at(-1), `archive ${sessionId}`);
  await service.close();
});

test('the reaper archives the session of a run not yet released, which keeps its entry and its result', async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = make(work, () => {}, sessions);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  sessions.end(sessionId, completed('Done.'));
  await service.untilEnded(HOST, sessionId, new AbortController().signal);
  await service.reap(LATER);
  assert.equal(sessions.calls.at(-1), `archive ${sessionId}`);
  assert.ok((await service.tauRuns.entry(sessionId)).archivedAt !== undefined);
  const result = await finish(service, HOST, sessionId);
  assert.equal(result.ok, true);
  await service.close();
});

test('a session archived once, then unarchived, is reaped no more', async t => {
  const {work, tauDir, call} = await fixture(t);
  const sessions = new FakeSessions();
  const service = make(work, () => {}, sessions);
  const {sessionId} = await startIn(service, HOST, tauDir, call, work);
  sessions.end(sessionId, completed('Done.'));
  await finish(service, HOST, sessionId);
  await service.followArchive(new Set([sessionId]));
  await service.followArchive(new Set());
  await service.release(HOST, sessionId);
  await service.reap(LATER);
  assert.ok(!sessions.calls.some(made => made.startsWith('archive')));
  assert.ok(service.tauRuns.isTau(sessionId));
  await service.close();
});

test('a service started later reaps the runs released before, from what their entries keep', async t => {
  const {work, tauDir, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const before = new FakeSessions();
  const first = make(work, () => {}, before, boxes);
  const {sessionId} = await startIn(first, HOST, tauDir, call, work);
  before.end(sessionId, completed('Done.'));
  await finish(first, HOST, sessionId);
  await first.release(HOST, sessionId);
  await first.close();

  const sessions = new FakeSessions();
  const later = make(work, () => {}, sessions, boxes);
  await later.tauRuns.load();
  await later.load();
  await later.reap(LATER);
  assert.deepEqual(sessions.calls, [`archive ${sessionId}`]);
  assert.ok(!later.tauRuns.isTau(sessionId));
  await later.close();
});
