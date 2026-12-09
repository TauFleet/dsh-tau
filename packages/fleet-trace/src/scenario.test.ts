import assert from 'node:assert/strict';
import {
  mkdtemp,
  chmod,
  stat,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {finished} from 'node:stream/promises';
import {
  copyBundleFiles,
  createPrivateLog,
  expandFixture,
  prepareOutput,
} from './scenario.ts';
import {capturedArgs} from './model.ts';

async function fixture(t: {
  after(fn: () => Promise<void>): void;
}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'fleet-trace-fixture-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  return root;
}

test('fixture expansion is explicit and preserves TAU placeholders', () => {
  assert.deepEqual(
    expandFixture(
      {path: '${BUNDLE:plugin}/skills', args: ['${self}', '${project}']},
      {plugin: '/tmp/staged'},
    ),
    {path: '/tmp/staged/skills', args: ['${self}', '${project}']},
  );
  assert.throws(
    () => expandFixture('${ENV:FLEET_TRACE_TEST_UNSET_143125}'),
    /undefined fixture/u,
  );
  assert.throws(() => expandFixture('${BUNDLE:missing}'), /undefined fixture/u);
});

test('output validation never deletes existing content or protected sources', async t => {
  const root = await fixture(t);
  const source = join(root, 'source');
  await mkdir(source);
  await writeFile(join(source, 'keep'), 'unchanged');
  for (const path of [
    '/',
    homedir(),
    tmpdir(),
    root,
    source,
    join(source, 'out'),
  ]) {
    assert.throws(() => prepareOutput(path, [source]));
  }
  const output = join(root, 'output');
  assert.equal(prepareOutput(output, [source]), output);
  await writeFile(join(output, 'evidence'), 'keep this too');
  assert.throws(() => prepareOutput(output, [source]), /absent or empty/u);
  assert.equal(
    await readFile(join(output, 'evidence'), 'utf8'),
    'keep this too',
  );
  assert.equal(await readFile(join(source, 'keep'), 'utf8'), 'unchanged');
  await symlink(source, join(root, 'alias'));
  assert.throws(
    () => prepareOutput(join(root, 'alias', 'out'), []),
    /symbolic link/u,
  );
});

test('existing public empty output becomes private and logs are explicitly private', async t => {
  const root = await fixture(t);
  const out = join(root, 'existing-public-output');
  await mkdir(out, {mode: 0o755});
  await chmod(out, 0o755);
  assert.equal((await stat(out)).mode & 0o777, 0o755);
  prepareOutput(out, []);
  assert.equal((await stat(out)).mode & 0o777, 0o700);
  for (const name of ['dsh.log', 'fleet.log']) {
    const file = join(out, name);
    const log = createPrivateLog(file);
    log.end('private fixture log');
    await finished(log);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
});

test('external bundle staging preserves selected original bytes without source mutations', async t => {
  const root = await fixture(t);
  const source = join(root, 'source');
  const target = join(root, 'target');
  await mkdir(join(source, 'skills'), {recursive: true});
  await writeFile(join(source, 'package.json'), '{"name":"fixture"}\n');
  await writeFile(join(source, 'skills', 'SKILL.md'), 'original bytes\n');
  copyBundleFiles(source, target, ['package.json', 'skills']);
  assert.equal(
    await readFile(join(target, 'skills', 'SKILL.md'), 'utf8'),
    'original bytes\n',
  );
  assert.deepEqual((await readdir(source)).sort(), ['package.json', 'skills']);
  assert.throws(
    () => copyBundleFiles(source, join(root, 'bad'), ['../source']),
    /package.json/u,
  );
  await symlink('SKILL.md', join(source, 'skills', 'link'));
  assert.throws(
    () =>
      copyBundleFiles(source, join(root, 'linked'), ['package.json', 'skills']),
    /unsupported external/u,
  );
});

test('scripted tool captures use actual tool results and reject missing evidence', () => {
  const step = {
    tool: 'job_output',
    captures: {job: 'started background job ([a-z0-9-]+)'},
    args: {job_id: '{{capture:job}}', wait: true},
  };
  assert.deepEqual(
    capturedArgs(step, ['old result', 'started background job job-123']),
    {job_id: 'job-123', wait: true},
  );
  assert.throws(
    () => capturedArgs(step, ['launch was rejected']),
    /did not match/u,
  );
  assert.throws(
    () => capturedArgs({tool: 'read', args: {path: '{{capture:missing}}'}}, []),
    /undefined scripted capture/u,
  );
});
