import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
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
  checkTafCall,
  describeTaf,
  loadTaf,
  packTaf,
} from '@sleepymug/tau/format';
import {Fleet} from '@sleepymug/fleet';
import type {Admit, Caller, Harness, RunBox} from '@sleepymug/dsh-arun/harness';
import {systemPlatform} from '@sleepymug/dsh-arun/platform';
import {
  FakeFleet,
  FakeSessions,
  fleetOf,
  type TestBackend,
  type TestBackendOptions,
  testBackend,
} from '@sleepymug/dsh-arun/testing';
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
import {admit, BOX_ENV, type TafPlan} from './admission.ts';
import {tafHarness} from './harness.ts';
import {TafStore} from './tafs.ts';
import {PRIMERS, textOf} from '../primers/primers.ts';

/** A time past every run's archive grace. */
const LATER = new Date(8.64e15);
const run = promisify(execFile);

const PROMPT =
  'Add ${notes} to ${site} in a ${style} style, then write ${report} and fill ${pages}. You are ${self}.\n';
const EXPANDED =
  'Add /taf/in/notes.md to /taf/workspace/site in a terse style, then write /taf/out/report.md and fill /taf/out/pages. You are /taf/self.\n';

/**
 * A folder with a TAF that takes a file of each mode, and the caller's files
 * for it.
 */
async function fixture(t: {after(fn: () => Promise<void>): void}): Promise<{
  work: string;
  tafDir: string;
  call: Call;
}> {
  const work = await mkdtemp(join(tmpdir(), 'dsh-taf-test-'));
  t.after(() => rm(work, {recursive: true, force: true}));
  const tafDir = join(work, 'taf');
  await mkdir(tafDir);
  await writeFile(join(tafDir, 'PROMPT.md'), PROMPT);
  await writeFile(
    join(tafDir, 'taf.json'),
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
  return {work, tafDir, call};
}

/**
 * What the agent leaves in the box, by path: a file's text, or null for a
 * folder. By default, what the fixture's TAF declares at the places of its
 * `out` and `replace` files.
 */
type Left = Record<string, string | null>;

const LEFT: Left = {
  '/taf/workspace/site': null,
  '/taf/workspace/site/index.md': '# Home\n\nbuy milk\n',
  '/taf/workspace/site/milk.md': '# Milk\n',
  '/taf/out/report.md': 'Added milk.\n',
  '/taf/out/pages': null,
  '/taf/out/pages/a.md': 'A\n',
};

const SIGNAL = new AbortController().signal;

/** A client of the gateway's, as the host's `tau` command is. */
const HOST: Caller = {kind: 'client', user: 'me'};

/** A run set up, as the runs give it. */
type Started = Awaited<ReturnType<TestBackend['service']['submit']>>;

/** The runs, the TAF runner served on them, and their service, by caller. */
interface Service {
  readonly runs: TestBackend['runs'];
  readonly backend: TestBackend;
  readonly harness: ReturnType<typeof tafHarness>;
  /** The admission of a run of the TAF `taf` brings, for `call`. */
  admitting(
    about: {agent: string},
    taf: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
  ): Admit<TafPlan>;
  submit(
    caller: Caller,
    about: {agent: string; project?: string},
    taf: AsyncIterable<Uint8Array>,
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
 * The TAF runner on runs in `work`, loaded, with the runs at hand, its boxes
 * the fake gateway's, or `fleet`, and its runs' image, if any, `image`.
 */
async function make(
  work: string,
  log: (message: string) => void,
  sessions: FakeSessions,
  fleet: NonNullable<TestBackendOptions['fleet']> = new FakeFleet(work, LEFT),
  image?: string,
): Promise<Service> {
  const platform = {...systemPlatform(), log};
  const backend = await testBackend({work, fleet, sessions, platform});
  const harness = tafHarness({
    tafs: new TafStore(join(work, 'registered')),
    model: {current: () => ({})},
    platform,
    ...(image === undefined ? {} : {image}),
  });
  backend.serve(harness);
  const {service, runs} = backend;
  const name = harness.service.name;
  const admitting: Service['admitting'] = (about, taf, call) => folder =>
    admit(taf, call, {
      agent: about.agent,
      folder,
      ...(image === undefined ? {} : {image}),
    });
  return {
    runs,
    backend,
    harness,
    admitting,
    submit: (caller, about, taf, call) =>
      service.submit(
        harness as Harness,
        caller,
        about,
        admitting(about, taf, call) as Admit<unknown>,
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

/** A run's registry entry, as dsh-arun keeps it in `work`. */
async function entryOf(
  work: string,
  sessionId: string,
): Promise<Awaited<ReturnType<TestBackend['runs']['entry']>>> {
  return JSON.parse(
    await readFile(join(work, 'runs', `${sessionId}.json`), 'utf8'),
  ) as Awaited<ReturnType<TestBackend['runs']['entry']>>;
}

/**
 * A run of the TAF at `tafDir` for `call`, packed in `cwd`, as tau's client
 * packs it for its rpc adaptor: the TAF's archive and the call's, with what the
 * submit says of it, and where the caller has its outputs.
 */
function callOf(
  tafDir: string,
  call: Call,
  cwd: string,
): {
  about: {agent: string; project: string};
  taf: AsyncIterable<Uint8Array>;
  archive: AsyncIterable<Uint8Array>;
  targets: Targets;
} {
  const taf = loadTaf(tafDir);
  const agent = describeTaf(taf);
  const resolved = resolveCall(agent, call, cwd);
  checkTafCall(resolved);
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
    about: {agent: agent.name, project: cwd},
    taf: packTaf(taf),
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
 * Submit a run of the TAF at `tafDir` for `call`, packed in `cwd`, as a caller
 * does.
 */
async function startIn(
  service: Service,
  caller: Caller,
  tafDir: string,
  call: Call,
  cwd: string,
): Promise<Started> {
  const {about, taf, archive, targets} = callOf(tafDir, call, cwd);
  const started = await service.submit(caller, about, taf, archive);
  deliveries.set(started.sessionId, targets);
  return started;
}

/** Set up a run's box for the TAF at `tafDir` for `call`, packed in `cwd`. */
async function create(
  service: Service,
  tafDir: string,
  call: Call,
  cwd: string,
): Promise<Started> {
  const {about, taf, archive, targets} = callOf(tafDir, call, cwd);
  const started = await service.runs.create(
    service.harness as Harness,
    about,
    HOST,
    service.admitting(about, taf, archive) as Admit<unknown>,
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

test("a run of a TAF is admitted into its plan, its box, made with its run's context and the runner's taf, laid out from the TAF and the call", async t => {
  const {work, tafDir, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), fleet);

  const created = await create(service, tafDir, call, work);
  assert.equal(created.prompt, EXPANDED);
  assert.deepEqual(fleet.calls, [`create ${created.box}`, 'start', 'put /']);
  // Made with its run's context, and the runner's own service, taf.
  const spec = fleet.made.get(created.box)?.spec;
  assert.deepEqual(spec?.env, BOX_ENV);
  assert.ok(spec?.services.includes('taf'));
  assert.deepEqual(BOX_ENV, {TAF_CONTEXT: '/taf/context.json'});
  // Laid out here, and put in the box as one tree: everything where the box has
  // it.
  const root = fleet.root(created.box);
  assert.equal(
    await readFile(join(root, 'taf/in/notes.md'), 'utf8'),
    'buy milk\n',
  );
  assert.equal(
    await readFile(join(root, 'taf/workspace/site/index.md'), 'utf8'),
    '# Home\n',
  );
  assert.equal(
    await readFile(join(root, 'taf/self/PROMPT.md'), 'utf8'),
    PROMPT,
  );
  // tau's primers, each followed by dsh-taf's addition.
  for (const primer of PRIMERS) {
    assert.equal(
      await readFile(join(root, primer.box), 'utf8'),
      textOf(primer),
    );
  }
  assert.deepEqual(await readdir(join(root, 'taf/out')), ['pages']);
  assert.deepEqual(
    JSON.parse(await readFile(join(root, 'taf/context.json'), 'utf8')),
    {
      self: '/taf/self',
      files: {
        notes: '/taf/in/notes.md',
        site: '/taf/workspace/site',
        report: '/taf/out/report.md',
        pages: '/taf/out/pages',
      },
      args: {style: 'terse'},
    },
  );
  // The layout is kept, as the box is set up each time.
  assert.deepEqual(await readdir(join(work, 'runs', created.sessionId)), [
    'layout',
  ]);

  // The plan: its prompt, its files' places, its working directory, and the
  // runner's own part.
  const entry = await entryOf(work, created.sessionId);
  assert.equal(entry.prompt, EXPANDED);
  assert.deepEqual(entry.harness, {skills: []});
  assert.equal(entry.init, false);
  assert.deepEqual(entry.files, {
    notes: {
      mode: 'in',
      kind: 'file',
      base: 'notes.md',
      description: 'What to add.',
      place: '/taf/in/notes.md',
    },
    site: {
      mode: 'replace',
      kind: 'dir',
      base: 'site',
      description: 'The pages.',
      place: '/taf/workspace/site',
    },
    report: {
      mode: 'out',
      kind: 'file',
      base: 'report.md',
      description: 'What changed.',
      place: '/taf/out/report.md',
    },
    pages: {
      mode: 'out',
      kind: 'dir',
      base: 'pages',
      description: 'New pages.',
      place: '/taf/out/pages',
    },
  });
  assert.equal(entry.cwd, '/taf/workspace');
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

test("a TAF that asks dsh-taf for an image has its box made from it, and made again from it, in place of the runs' image", async t => {
  const {work, tafDir, call} = await fixture(t);
  const fleet = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), fleet, 'node');
  const {runs} = service;
  const plain = await create(service, tafDir, call, work);
  assert.equal(fleet.made.get(plain.box)?.spec.image, 'node');

  const metadata = JSON.parse(
    await readFile(join(tafDir, 'taf.json'), 'utf8'),
  ) as object;
  await writeFile(
    join(tafDir, 'taf.json'),
    JSON.stringify({
      ...metadata,
      backends: {'dsh-taf': {image: 'python'}, other: {image: 'ignored'}},
    }),
  );
  const {sessionId, box} = await create(service, tafDir, call, work);
  assert.equal(fleet.made.get(box)?.spec.image, 'python');
  // Set up again from the call, its box gone.
  await runs.stop(sessionId);
  fleet.lose(box);
  const again = await runs.boxFor(sessionId);
  assert.notEqual(again?.id, box);
  assert.equal(fleet.made.get(again?.id ?? '')?.spec.image, 'python');
});

test('submit refuses a TAF or a call that breaks the spec, or a call that does not fit the TAF, before it makes a box', async t => {
  const {work, tafDir, call} = await fixture(t);
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, new FakeSessions(), boxes);
  const about = {agent: 'taf', project: work};
  const taf = await bytesOf(packTaf(loadTaf(tafDir)));
  const whole = await bytesOf(callOf(tafDir, call, work).archive);
  await assert.rejects(
    service.submit(HOST, about, once(taf), once(whole.subarray(0, 1024))),
    /\[invalid_argument\] the call breaks the spec: /u,
  );
  const unfit = encodeCall(
    {files: {}, args: {style: 'terse'}},
    readContents([]),
  );
  await assert.rejects(
    service.submit(HOST, about, once(taf), unfit),
    /\[invalid_argument\] dsh-taf: the call does not fit the agent taf:\n {2}no file notes, site, report, pages, which the agent declares$/u,
  );
  // A TAF's problems name it by the run's agent.
  await mkdir(join(work, 'empty'));
  await assert.rejects(
    service.submit(
      HOST,
      {...about, agent: 'mine'},
      packTaf({dir: join(work, 'empty'), exclude: []}),
      encodeCall({files: {}, args: {}}, readContents([])),
    ),
    /\[invalid_argument\] the TAF mine: not a TAF \(no PROMPT\.md\)$/u,
  );
  // A TAF whose links lead out of it breaks the spec.
  await symlink('/etc/passwd', join(tafDir, 'leak.md'));
  await assert.rejects(
    service.submit(
      HOST,
      about,
      packTaf({dir: tafDir, exclude: []}),
      encodeCall({files: {}, args: {}}, readContents([])),
    ),
    /the TAF breaks the spec: taf\/leak\.md: leads to the absolute path \/etc\/passwd/u,
  );
  assert.deepEqual(boxes.calls, []);
  assert.deepEqual(await readdir(join(work, 'runs')), []);
});

/** Give the fixture's TAF an init, `node ${self}/init.mts`. */
async function withInit(tafDir: string): Promise<void> {
  const json = JSON.parse(
    await readFile(join(tafDir, 'taf.json'), 'utf8'),
  ) as object;
  await writeFile(
    join(tafDir, 'taf.json'),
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

test("a TAF's init runs in the agent's working directory before the agent, its ${self} expanded, and exiting 0 does the run without it, its stdout the final text", async t => {
  const {work, tafDir, call} = await fixture(t);
  await withInit(tafDir);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  boxes.spawn = async (_params, write) => {
    write('stdout', 'Did it ');
    write('stdout', 'all.\n');
    write('stderr', 'noise\n');
    return {code: 0, signal: null};
  };
  const service = await make(work, () => {}, sessions, boxes);
  const {sessionId} = await startIn(service, HOST, tafDir, call, work);
  const {project} = await entryOf(work, sessionId);
  assert.deepEqual(await finish(service, HOST, sessionId), {
    ok: true,
    text: 'Did it all.\n',
  });
  assert.deepEqual(spawned(boxes), [
    {argv: ['sh', '-c', 'node /taf/self/init.mts'], cwd: '/taf/workspace'},
  ]);
  // The session is made, and never prompted.
  assert.deepEqual(sessions.calls, [`create ${sessionId} ${project} taf taf`]);
  assert.equal(boxes.calls.at(-1), 'stop');
  assert.equal(
    await readFile(join(work, 'out', 'report.md'), 'utf8'),
    'Added milk.\n',
  );

  // Without what the TAF declares at its files, the run fails, as an agent's
  // does.
  boxes.left = {};
  const {sessionId: bare} = await startIn(service, HOST, tafDir, call, work);
  const failed = await finish(service, HOST, bare);
  assert.equal(failed.ok, false);
  assert.match(String(failed.failure), /did not leave what the call asks/u);
});

test("a TAF's init exiting 100 has the agent run on the prompt as it is, and any other ending tells the agent it failed", async t => {
  const {work, tafDir, call} = await fixture(t);
  await withInit(tafDir);
  const sessions = new FakeSessions();
  const boxes = new FakeFleet(work, LEFT);
  const service = await make(work, () => {}, sessions, boxes);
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
    const {sessionId} = await startIn(service, HOST, tafDir, call, work);
    const {promptRequestId} = await entryOf(work, sessionId);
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
      "This TAF's init, `node /taf/self/init.mts`, ran before you, and failed: it exited with 101. Do the task yourself, without it; what it left at your files' places is still there.",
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

/** A TAF's run as the caller of the runs it starts from its box. */
function from(sessionId: string): Caller {
  return {kind: 'run', run: sessionId};
}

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
 * its one user the admin {@link ADMIN}, in memory; and its client, as that
 * admin, through which the runs' boxes are made, and dsh-taf's service is
 * served.
 */
async function realFleet(
  t: {after(fn: () => Promise<void>): void},
  work: string,
): Promise<{client: Fleet; fleet: NonNullable<TestBackendOptions['fleet']>}> {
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
  t.after(async () => {
    await client.close();
    // The gateway leaves its boxes running as it closes; the test's go with it.
    const admin: User = {id: ADMIN, role: 'admin'};
    for (const box of gateway.listBoxes({}, admin)) {
      await gateway.removeBox(box.id, admin).catch(() => {});
    }
    await serving.close();
  });
  return {client, fleet: fleetOf(client)};
}

/**
 * The TAF runner on runs in `work`, its boxes the real gateway's, and its
 * service served there, as dsh-taf serves it.
 */
async function served(
  t: {after(fn: () => Promise<void>): void},
  work: string,
  sessions: FakeSessions,
): Promise<Service> {
  const {client, fleet} = await realFleet(t, work);
  const service = await make(work, () => {}, sessions, fleet);
  await client.serve(service.backend.definition(service.harness));
  return service;
}

test(
  "a real box has a TAF's run laid out where tau's places say, with its run's context and the tau command",
  {skip: await absent(IMAGE)},
  async t => {
    const {work, tafDir, call} = await fixture(t);
    const service = await served(t, work, new FakeSessions());
    const {sessionId, box, prompt} = await create(service, tafDir, call, work);
    try {
      assert.equal(prompt, EXPANDED);
      await service.runs.start(sessionId);
      const started = await service.runs.boxFor(sessionId);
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
        'find /taf -path /taf/self/node_modules -prune -o -not -type d -print',
      );
      assert.deepEqual(found.stdout.trim().split('\n').sort(), [
        '/taf/TAF.md',
        '/taf/TAF_DEV.md',
        '/taf/context.json',
        '/taf/in/notes.md',
        '/taf/self/PROMPT.md',
        '/taf/self/taf.json',
        '/taf/workspace/site/index.md',
      ]);
      // Its run's context, which TAF_CONTEXT names for every process.
      assert.deepEqual(JSON.parse((await exec('cat "$TAF_CONTEXT"')).stdout), {
        self: '/taf/self',
        files: {
          notes: '/taf/in/notes.md',
          site: '/taf/workspace/site',
          report: '/taf/out/report.md',
          pages: '/taf/out/pages',
        },
        args: {style: 'terse'},
      });
      // The command of the gateway's service taf is there, for the agent to run
      // TAFs.
      assert.match((await exec('tau --help')).stdout, /^usage: tau agents/u);
      assert.equal((await exec('echo "$TAU_ADAPTOR"')).stdout.trim(), 'fleet');
      assert.equal((await exec('cat /taf/in/notes.md')).stdout, 'buy milk\n');
      assert.equal((await exec('test -d /taf/out/pages')).code, 0);
      // The caller's folder, where dsh runs the session's work, is
      // /taf/workspace in the box, and not there at its own path.
      assert.notEqual((await exec(`test -e ${await realpath(work)}`)).code, 0);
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
  "a real box runs a TAF's init in the agent's working directory, which reads the run's context, and a run of a TAF from the box reaches the backend as the box's run's",
  {skip: await absent(IMAGE)},
  async t => {
    const {work, tafDir, call} = await fixture(t);
    await withInit(tafDir);
    await writeFile(
      join(tafDir, 'init.mts'),
      [
        'import { mkdirSync, readFileSync, writeFileSync } from "node:fs"',
        'const twice = (text: string): string => `${text}, ${text}`',
        'const { files, args } = JSON.parse(readFileSync(process.env.TAF_CONTEXT as string, "utf8"))',
        'writeFileSync(files.report, `${twice(args.style)}\\n`)',
        'mkdirSync(files.pages, { recursive: true })',
        'console.log(`${twice("done")} in ${process.cwd()}`)',
      ].join('\n'),
    );
    const sessions = new FakeSessions();
    const service = await served(t, work, sessions);
    const {sessionId, box} = await startIn(service, HOST, tafDir, call, work);
    try {
      assert.deepEqual(await finish(service, HOST, sessionId), {
        ok: true,
        text: 'done, done in /taf/workspace\n',
      });
      assert.equal(
        await readFile(join(work, 'out', 'report.md'), 'utf8'),
        'terse, terse\n',
      );
      assert.equal(sessions.calls.length, 1);
      // The box's tau command reaches the runner, through the gateway's service
      // taf, as this run's session, whose child its run is, its id the
      // runner's.
      const held = (await service.runs.boxFor(sessionId)) as RunBox;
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
        .slice('fleet:taf/'.length);
      assert.deepEqual(
        (await service.list(from(sessionId))).map(status => [
          status.sessionId,
          status.parent,
          status.agent,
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
