import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Code, ConnectError, createRouterTransport} from '@connectrpc/connect';
import {Agents, createRpcAdaptor, Runs} from '@sleepymug/tau/rpc';
import {systemPlatform} from '@sleepymug/dsh-tau/platform';
import {
  FakeFleet,
  FakeSessions,
  type TestBackend,
  testBackend,
} from '@sleepymug/dsh-tau/testing';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import type {MessageInitShape} from '@bufbuild/protobuf';
import type {CallerSchema} from '@sleepymug/fleet-protocol/gateway';
import {encodeCaller, HEADERS} from '@sleepymug/fleet-protocol/wire';
import {
  createClient,
  createTafClient,
  type TafClient,
  type TauClient,
} from '@sleepymug/tau';
import {createTafRpcAdaptor, Registry, Tafs} from '@sleepymug/tau/taf/rpc';
import {REGISTER_CAP, tafHarness} from './harness.ts';
import {tafStores} from './tafs.ts';

/** tau's client, and the TAF client on it, of one caller. */
type Clients = TauClient & {readonly tafs: TafClient};

/** A folder of the test's, the runs on it, and dsh-taf's service. */
async function served(t: {after(fn: () => Promise<void>): void}): Promise<{
  work: string;
  fleet: FakeFleet;
  sessions: FakeSessions;
  backend: TestBackend;
  definition: ReturnType<TestBackend['definition']>;
  client: Clients;
  clientOf: (user: string) => Clients;
  /**
   * A box's programs' client, the box `box` of the user `me`, granted `caps`
   * of taf's.
   */
  boxClient: (box: string, caps?: readonly string[]) => Clients;
}> {
  const work = await realpath(
    await mkdtemp(join(tmpdir(), 'dsh-taf-service-')),
  );
  const fleet = new FakeFleet(work);
  const sessions = new FakeSessions();
  const backend = await testBackend({work, fleet, sessions});
  t.after(async () => {
    await backend.close();
    await rm(work, {recursive: true, force: true});
  });
  const definition = backend.definition(
    tafHarness({
      tafs: tafStores(join(work, 'registered')),
      model: {current: () => ({})},
      platform: {...systemPlatform(), log: () => {}},
    }),
  );
  // As the gateway carries a call from `from`, holding the caps of taf's the
  // gateway keeps for it.
  const clientOver = (
    from: MessageInitShape<typeof CallerSchema>['from'],
    caps: () => string[],
  ): Clients => {
    const transport = createRouterTransport(definition.routes, {
      transport: {
        interceptors: [
          next => request => {
            request.header.set(
              HEADERS.caller,
              encodeCaller({from, caps: caps()}),
            );
            return next(request);
          },
        ],
      },
    });
    const options = {transport, project: work};
    const client = createClient({adaptors: {rpc: createRpcAdaptor(options)}});
    const tafs = createTafClient({
      client,
      adaptors: {rpc: createTafRpcAdaptor(options)},
    });
    return {...client, tafs};
  };
  // A client of the gateway's, its user's.
  const clientOf = (user: string): Clients =>
    clientOver({case: 'client', value: {user}}, () => [
      REGISTER_CAP,
      ...backend.capsOf({kind: 'client', user}, 'taf'),
    ]);
  const client = clientOf('me');
  return {
    work,
    fleet,
    sessions,
    backend,
    definition,
    client,
    clientOf,
    boxClient: (box, caps = []) =>
      clientOver(
        {case: 'box', value: {id: box, labels: {}, owner: 'me', parents: []}},
        () => [
          ...caps,
          ...backend.capsOf({kind: 'box', box, owner: 'me'}, 'taf'),
        ],
      ),
  };
}

/** A TAF at `dir` that says `prompt`, and takes no files. */
async function tafAt(
  dir: string,
  prompt: string,
  description = 'Greets.',
): Promise<string> {
  await mkdir(dir, {recursive: true});
  await writeFile(join(dir, 'PROMPT.md'), prompt);
  await writeFile(join(dir, 'taf.json'), JSON.stringify({description}));
  return dir;
}

test("dsh-taf's service is fleet's taf, tau's API and taf.v1's, private, its client tau's, which the gateway's own tau brings, with TAF.md", async t => {
  const {definition} = await served(t);
  assert.equal(definition.name, 'taf');
  assert.deepEqual(
    definition.services.map(service =>
      typeof service === 'string' ? service : service.typeName,
    ),
    [Agents, Runs, Tafs, Registry].map(({typeName}) => typeName),
  );
  assert.equal(definition.public, undefined);
  assert.equal(definition.package, undefined);
  assert.ok(
    String(definition.client).endsWith(`${BOX_LAYOUT.services}/tau/TAF.md.`),
  );
});

test('the TAFs registered with dsh-taf are its agents, described as tau describes them, one registered again by its name replacing it, and one dropped no more', async t => {
  const {work, client} = await served(t);
  await client.tafs.register(await tafAt(join(work, 'greet'), 'Say hi.\n'));
  assert.deepEqual(
    (await client.agents()).agents.map(({name, description}) => [
      name,
      description,
    ]),
    [['greet', 'Greets.']],
  );
  await client.tafs.register(
    await tafAt(join(work, 'other'), 'Say bye.\n', 'Says bye.'),
    {name: 'greet'},
  );
  assert.equal((await client.describe('greet')).description, 'Says bye.');
  await client.tafs.unregister('greet');
  assert.deepEqual(await client.agents(), {agents: [], missing: []});
  await assert.rejects(
    client.describe('greet'),
    (error: unknown) =>
      error instanceof Error &&
      error.cause instanceof ConnectError &&
      error.cause.code === Code.NotFound,
  );
  assert.ok(!existsSync(join(work, 'registered', 'me', 'greet')));
});

test("a box granted taf:register registers TAFs as its user's agents, which its user, and another box granted it, register again and unregister", async t => {
  const {work, client, boxClient} = await served(t);
  const box = boxClient('box-0000000000000001', [REGISTER_CAP]);
  const other = boxClient('box-0000000000000002', [REGISTER_CAP]);
  await box.tafs.register(await tafAt(join(work, 'greet'), 'Say hi.\n'));
  await other.tafs.register(
    await tafAt(join(work, 'again'), 'Say hi again.\n', 'Greets again.'),
    {name: 'greet'},
  );
  await client.tafs.register(
    await tafAt(join(work, 'other'), 'Say bye.\n', 'Says bye.'),
    {name: 'greet'},
  );
  assert.equal((await client.describe('greet')).description, 'Says bye.');
  await other.tafs.unregister('greet');
  assert.deepEqual(await box.agents(), {agents: [], missing: []});
});

test("each user's TAFs registered are its own agents: two users register one name, each its own TAF", async t => {
  const {work, client, clientOf} = await served(t);
  const you = clientOf('you');
  await client.tafs.register(await tafAt(join(work, 'mine'), 'Say hi.\n'), {
    name: 'greet',
  });
  await you.tafs.register(
    await tafAt(join(work, 'yours'), 'Say bye.\n', 'Says bye.'),
    {name: 'greet'},
  );
  assert.equal((await client.describe('greet')).description, 'Greets.');
  assert.equal((await you.describe('greet')).description, 'Says bye.');
});

test('a run of a TAF registered runs it by its name, as it was when the run began, through the box set up again too', async t => {
  const {work, fleet, sessions, backend, client} = await served(t);
  await client.tafs.register(await tafAt(join(work, 'greet'), 'Say hi.\n'));
  const run = await client.start('greet', {}, {cwd: work});
  const [sessionId] = run.id.split(':').slice(-1) as [string];
  const entry = await backend.runs.entry(sessionId);
  assert.equal(entry.agent, 'greet');
  assert.equal(entry.prompt, 'Say hi.\n');
  // Registered again, it changes no run of it under way.
  await client.tafs.register(await tafAt(join(work, 'greet'), 'Say bye.\n'));
  await backend.runs.stop(sessionId);
  fleet.lose(entry.box);
  const again = await backend.runs.boxFor(sessionId);
  assert.equal(
    await readFile(
      join(fleet.root(String(again?.id)), 'taf/self/PROMPT.md'),
      'utf8',
    ),
    'Say hi.\n',
  );
  sessions.end(sessionId, {ok: true, text: 'Hi.'});
  assert.deepEqual(await run.finish(), {result: 1, ok: true, text: 'Hi.'});
});

test("a run of a TAF a call brings goes through taf.v1.Tafs to the same runs, as its caller's", async t => {
  const {work, sessions, client} = await served(t);
  const run = await client.tafs.start(
    await tafAt(join(work, 'brought'), 'Bring it.\n'),
    {},
    {cwd: work},
  );
  const [sessionId] = run.id.split(':').slice(-1) as [string];
  assert.ok(sessions.calls.includes(`create ${sessionId} ${work} taf brought`));
  assert.deepEqual(
    (await client.runs()).runs.map(({agent, status}) => [agent, status.state]),
    [['brought', 'running']],
  );
  await run.release();
  assert.deepEqual(await client.runs(), {runs: [], missing: []});
});
