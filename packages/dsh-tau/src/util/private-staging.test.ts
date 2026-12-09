import assert from 'node:assert/strict';
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {FileType} from '@sleepymug/fleet-protocol/box';
import {packTree} from '@sleepymug/fleet-protocol/pack';
import {packIn} from '../tau/placement.ts';
import type {FleetBoxPort} from '../tau/ports.ts';
import {createPrivateStaging, removePrivateStaging} from './private-staging.ts';

/** Private test parent; only test-owned directories are ever repaired. */
async function fixture(t: {after(fn: () => Promise<void>): void}) {
  const parent = await mkdtemp(join(tmpdir(), 'tau-staging-'));
  t.after(() => rm(parent, {recursive: true, force: true}));
  return parent;
}

test('cleanup repairs read-only nested owned directories', async t => {
  const parent = await fixture(t);
  const staging = await createPrivateStaging(join(parent, 'box'), parent);
  const outer = join(staging.path, 'project');
  const inner = join(outer, 'intent');
  await mkdir(inner, {recursive: true});
  await writeFile(join(inner, 'brainstorm.md'), 'protected input');
  await chmod(inner, 0o500);
  await chmod(outer, 0o000);
  await chmod(staging.path, 0o500);
  await removePrivateStaging(staging);
  await assert.rejects(lstat(staging.path), {code: 'ENOENT'});
});

test('cleanup does not follow or chmod symlink targets outside staging', async t => {
  const parent = await fixture(t);
  const external = join(parent, 'external');
  await mkdir(external);
  await writeFile(join(external, 'keep'), 'must stay');
  await chmod(external, 0o500);
  const before = await stat(external);
  const staging = await createPrivateStaging(join(parent, 'box'), parent);
  await symlink(external, join(staging.path, 'external-link'));
  await symlink(join(external, 'missing'), join(staging.path, 'dangling-link'));
  await removePrivateStaging(staging);
  const after = await stat(external);
  assert.equal(after.mode, before.mode);
  assert.equal(after.ino, before.ino);
  assert.equal(await readFile(join(external, 'keep'), 'utf8'), 'must stay');
  await chmod(external, 0o700);
});

test('reject arbitrary existing data, root, relative paths and forged tokens', async t => {
  const parent = await fixture(t);
  const data = join(parent, 'caller-data');
  await mkdir(data);
  await writeFile(join(data, 'keep'), 'keep');
  await assert.rejects(createPrivateStaging(data, parent), {code: 'EEXIST'});
  await assert.rejects(createPrivateStaging('/', parent), /controlled child/);
  await assert.rejects(
    createPrivateStaging('relative', parent),
    /controlled child/,
  );
  await assert.rejects(createPrivateStaging(parent, '/'), /controlled child/);
  await assert.rejects(removePrivateStaging({path: data}), /authority/);
  assert.equal(await readFile(join(data, 'keep'), 'utf8'), 'keep');
});

test('reject a symlink parent and a replaced staging root without following it', async t => {
  const parent = await fixture(t);
  const linkedParent = `${parent}-link`;
  await symlink(parent, linkedParent);
  t.after(() => rm(linkedParent));
  await assert.rejects(
    createPrivateStaging(join(linkedParent, 'box'), linkedParent),
    /private owned directory/,
  );
  const staging = await createPrivateStaging(join(parent, 'box'), parent);
  await rm(staging.path, {recursive: true});
  const external = join(parent, 'external');
  await mkdir(external);
  await writeFile(join(external, 'keep'), 'keep');
  await symlink(external, staging.path);
  await assert.rejects(removePrivateStaging(staging), /replaced/);
  assert.equal(await readFile(join(external, 'keep'), 'utf8'), 'keep');
});

test('packIn returns its successful outcome despite read-only extracted intent', async t => {
  const parent = await fixture(t);
  const project = join(parent, 'source');
  const intent = join(project, 'intent');
  await mkdir(intent, {recursive: true});
  await writeFile(join(intent, 'brainstorm.md'), 'do not change');
  await chmod(intent, 0o555);
  const originalMode = (await stat(intent)).mode;
  const boxFixture = {
    api: {stat: async () => ({info: {type: FileType.DIRECTORY}})},
    get: () => packTree(project),
  };
  const box = boxFixture as unknown as FleetBoxPort;
  const scratch = join(parent, 'box');
  const result = await packIn(
    async () => box,
    {ok: true, text: 'engineering finished'},
    {
      project: {
        kind: 'dir',
        mode: 'replace',
        base: 'project',
        place: '/tau/workspace/project',
      },
    },
    join(parent, 'result.tar'),
    scratch,
  );
  assert.deepEqual(result, {ok: true, text: 'engineering finished'});
  await assert.rejects(lstat(scratch), {code: 'ENOENT'});
  assert.equal((await stat(intent)).mode, originalMode);
  assert.equal(
    await readFile(join(intent, 'brainstorm.md'), 'utf8'),
    'do not change',
  );
  await chmod(intent, 0o700);
});

test('successful cleanup preserves the real failed outcome instead of throwing EACCES', async t => {
  const parent = await fixture(t);
  const scratch = join(parent, 'box');
  const result = await packIn(
    async () => {
      const intent = join(scratch, 'project', 'intent');
      await mkdir(intent, {recursive: true});
      await writeFile(join(intent, 'brainstorm.md'), 'input');
      await chmod(intent, 0o500);
      throw new Error('real fetch failure');
    },
    {ok: true, text: 'original final text'},
    {},
    join(parent, 'result.tar'),
    scratch,
  );
  assert.equal(result.ok, false);
  assert.equal(result.text, 'original final text');
  assert.match(result.failure ?? '', /real fetch failure/);
  await assert.rejects(lstat(scratch), {code: 'ENOENT'});
});
