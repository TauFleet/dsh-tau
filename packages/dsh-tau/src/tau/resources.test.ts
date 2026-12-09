import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {packCall} from '@sleepymug/tau/wire-tar';
import {manualPlatform} from '../platform.test.util.ts';
import {FakeFleet} from './fake-fleet.test.util.ts';
import {Registry} from './registry.ts';
import {
  installResources,
  snapshotResources,
  validateResourceRoots,
} from './resources.ts';
import {TauRuns} from './runs.ts';

async function fixture(t: {after(fn: () => Promise<void>): void}): Promise<{
  work: string;
  source: string;
  run: string;
  fleet: FakeFleet;
}> {
  const work = await mkdtemp(join(tmpdir(), 'dsh-tau-resources-'));
  t.after(() => rm(work, {recursive: true, force: true}));
  const source = join(work, 'plugin', 'skills');
  const run = join(work, 'run');
  await mkdir(source, {recursive: true});
  await mkdir(run);
  await writeFile(join(source, 'SKILL.md'), 'original skill\n');
  return {work, source, run, fleet: new FakeFleet(work)};
}

test('resources require normalized absolute roots with no managed-directory or mutual overlap', () => {
  for (const roots of [
    ['relative'],
    ['/'],
    ['/tmp/../tau'],
    ['/tmp/plugin/'],
    ['/tau/plugin'],
    ['/fleet'],
    ['/run/plugin'],
    ['/proc/data'],
    ['/etc/config'],
    ['/tmp/plugin', '/tmp/plugin/skills'],
    ['/tmp/plugin', '/tmp/plugin'],
    ['/tmp/plugin/.git/config'],
    ['/tmp/user/.ssh/config'],
    ['/tmp/user/.aws/config'],
  ]) {
    assert.throws(() => validateResourceRoots(roots));
  }
  validateResourceRoots([
    '/tmp/plugin/skills',
    '/tmp/plugin/framework',
    '/tmp/plugin/requirements.txt',
  ]);
});

test('no resources is compatible with old runs and performs no box calls', async t => {
  const {run, fleet} = await fixture(t);
  assert.equal(await snapshotResources([], run), undefined);
  await installResources(undefined, run, fleet.box('not-a-box'));
  assert.deepEqual(fleet.calls, []);
});

test('a directory and a file are restored at the same absolute paths from saved bytes, not live sources', async t => {
  const {work, source, run, fleet} = await fixture(t);
  const file = join(work, 'plugin', 'requirements.txt');
  await writeFile(file, 'jsonschema\n');
  const snapshot = await snapshotResources([source, file], run);
  assert.equal(snapshot?.version, 1);
  assert.equal(snapshot?.entries.length, 2);
  await writeFile(join(source, 'SKILL.md'), 'changed on host\n');
  await rm(file);
  const restored = JSON.parse(JSON.stringify(snapshot)) as NonNullable<
    typeof snapshot
  >;
  for (let i = 0; i < 2; i++) {
    const id = await fleet.create({labels: {}, env: {}, services: []});
    const box = fleet.box(id);
    await box.start();
    await installResources(restored, run, box);
    assert.equal(
      await readFile(join(fleet.root(id), source, 'SKILL.md'), 'utf8'),
      'original skill\n',
    );
    assert.equal(
      await readFile(join(fleet.root(id), file), 'utf8'),
      'jsonschema\n',
    );
  }
  await assert.rejects(snapshotResources([source], run), /EEXIST/u);
});

test('symbolic links in roots, ancestors and contents are rejected, including internal links', async t => {
  const {work, source, run} = await fixture(t);
  const alias = join(work, 'alias');
  await symlink(join(work, 'plugin'), alias);
  await assert.rejects(
    snapshotResources([join(alias, 'skills')], run),
    /symbolic link/u,
  );
  const next = join(work, 'run-next');
  await mkdir(next);
  await symlink('SKILL.md', join(source, 'internal'));
  await assert.rejects(snapshotResources([source], next), /symbolic links/u);
  const third = join(work, 'run-third');
  await mkdir(third);
  await assert.rejects(snapshotResources([alias], third), /symbolic link/u);
});

test('whole-repository metadata, dependency trees and possible credentials fail closed', async t => {
  const {work} = await fixture(t);
  for (const [i, name] of [
    '.git',
    'node_modules',
    '.env',
    '.env.local',
    'credentials.json',
    'private.key',
  ].entries()) {
    const source = join(work, `unsafe-${i}`);
    const run = join(work, `run-${i}`);
    await mkdir(source);
    await mkdir(run);
    await writeFile(join(source, name), 'not copied\n');
    await assert.rejects(
      snapshotResources([source], run),
      /excluded metadata or a possible secret/u,
    );
  }
});

test('snapshots cannot recursively include their own run storage', async t => {
  const {work, run} = await fixture(t);
  await assert.rejects(snapshotResources([work], run), /run storage/u);
});

test('tampered or missing archive fails before installation', async t => {
  const {source, run, fleet} = await fixture(t);
  const snapshot = await snapshotResources([source], run);
  assert.ok(snapshot);
  const id = await fleet.create({labels: {}, env: {}, services: []});
  const box = fleet.box(id);
  await box.start();
  await writeFile(join(run, 'resources', '0.tar'), 'corrupt');
  await assert.rejects(
    installResources(snapshot, run, box),
    /digest mismatch/u,
  );
  assert.equal(
    fleet.calls.some(call => call.startsWith('put ')),
    false,
  );
  await rm(join(run, 'resources', '0.tar'));
  await assert.rejects(installResources(snapshot, run, box), /ENOENT/u);
});

test('box targets cannot overwrite an existing path or traverse an image symlink', async t => {
  const {source, run, fleet} = await fixture(t);
  const snapshot = await snapshotResources([source], run);
  const id = await fleet.create({labels: {}, env: {}, services: []});
  const box = fleet.box(id);
  await box.start();
  await mkdir(join(fleet.root(id), source), {recursive: true});
  await assert.rejects(installResources(snapshot, run, box), /already exists/u);
  const other = await fleet.create({labels: {}, env: {}, services: []});
  const otherBox = fleet.box(other);
  await otherBox.start();
  await symlink('/tmp', join(fleet.root(other), 'tmp'));
  await assert.rejects(
    installResources(snapshot, run, otherBox),
    /symbolic-link parent/u,
  );
});

test('TauRuns records resource identity and reconstructs with its original archives after restart and config changes', async t => {
  const {work, source, fleet} = await fixture(t);
  const tau = join(work, 'tau');
  await mkdir(tau);
  await writeFile(
    join(tau, 'PROMPT.md'),
    'Read the shared plugin resources.\n',
  );
  const registry = new Registry(join(work, 'runs'));
  const runs = new TauRuns({
    registry,
    fleet,
    platform: manualPlatform(),
    resourceRoots: [source],
  });
  const started = await runs.create(
    packCall({tau, exclude: [], envelope: {files: {}, args: {}}, inputs: {}}),
    {title: 'resources', project: work},
  );
  const entry = await registry.get(started.sessionId);
  assert.equal(entry.resources?.entries[0]?.path, source);
  assert.equal(
    await readFile(join(fleet.root(started.box), source, 'SKILL.md'), 'utf8'),
    'original skill\n',
  );
  await runs.close();
  await rm(source, {recursive: true});
  fleet.lose(started.box);
  // Neither the absent source nor this runtime's empty config is consulted.
  const again = new TauRuns({
    registry,
    fleet,
    platform: manualPlatform(),
    resourceRoots: [],
  });
  t.after(() => again.close());
  await again.load();
  const held = await again.hold(started.sessionId, {kind: 'file', id: 'test'});
  assert.ok(held);
  try {
    assert.notEqual(held.box.id, started.box);
    assert.equal(
      await readFile(join(fleet.root(held.box.id), source, 'SKILL.md'), 'utf8'),
      'original skill\n',
    );
    assert.deepEqual(
      (await registry.get(started.sessionId)).resources,
      entry.resources,
    );
  } finally {
    held.release();
  }
});
