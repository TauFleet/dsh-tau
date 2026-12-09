import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {TauMembers} from '../dsh/members.ts';
import {memberBoxes} from './member-boxes.ts';
import type {RunBox, TauBoxes} from './ports.ts';
import type {Entry} from './registry.ts';

test('box facade delegates every member operation to its root and keeps held release after sealing', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'tau-member-boxes-'));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const entry: Entry = {
    sessionId: 'root',
    box: 'box',
    title: 'task',
    prompt: '',
    promptRequestId: 'request',
    createdAt: 'now',
    files: {},
    project: '/project',
    cwd: '/tau/workspace',
  };
  const roots = {
    isTau: (id: string) => id === 'root',
    entry: async (id: string) => {
      assert.equal(id, 'root');
      return entry;
    },
  };
  const members = new TauMembers({
    roots,
    file: join(folder, 'members.json'),
    catalog: async () => true,
  });
  await members.load();
  await members.admit({
    sessionId: 'child',
    parentId: 'root',
    preset: 'tau',
    owned: true,
  });
  const calls: string[] = [];
  let released = 0;
  const boxIdentity: Pick<RunBox, 'id'> = {id: 'shared-box'};
  const box = boxIdentity as RunBox;
  const runs: TauBoxes = {
    ...roots,
    boxPath: (id, path) => {
      assert.equal(id, 'root');
      return path.replace('/project', '/tau/workspace');
    },
    boxFor: async id => {
      calls.push(id);
      return box;
    },
    hold: async (id, occupant) => {
      calls.push(`${id}/${occupant.id}`);
      return {
        box,
        release: () => {
          released++;
        },
      };
    },
    occupy: (id, occupant) => {
      calls.push(`${id}/${occupant.id}`);
      return () => {
        released++;
      };
    },
  };
  const facade = memberBoxes(runs, members);
  assert.equal(facade.rootOf('child'), 'root');
  assert.equal(facade.isTau('child'), true);
  assert.equal(roots.isTau('child'), false);
  assert.equal(await facade.entry('child'), entry);
  assert.equal(
    facade.boxPath('child', '/project/design/a.v'),
    '/tau/workspace/design/a.v',
  );
  assert.equal(await facade.boxFor('child'), box);
  const held = await facade.hold('child', {kind: 'file', id: 'read'});
  assert.equal(held?.box, box);
  const release = facade.occupy('child', {kind: 'turn', id: 'agent'});
  assert.deepEqual(calls, ['root', 'root/child:read', 'root/child:agent']);
  await members.seal('root');
  assert.equal(facade.rootOf('child'), undefined);
  assert.equal(members.associatedRoot('child'), 'root');
  held?.release();
  release();
  assert.equal(released, 2);
  await assert.rejects(
    facade.hold('child', {kind: 'file', id: 'late'}),
    /no active/,
  );
  assert.throws(() => facade.boxPath('child', '/etc/passwd'), /no active/);
  assert.equal(facade.isTau('unrelated'), false);
});

test('world access rechecks a root released after synchronous lookup', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'tau-member-boxes-'));
  t.after(() => rm(folder, {recursive: true, force: true}));
  const entry: Entry = {
    sessionId: 'root',
    box: 'box',
    title: 'task',
    project: '/project',
    cwd: '/tau/workspace',
    prompt: '',
    promptRequestId: 'request',
    createdAt: 'now',
    files: {},
  };
  const roots = {
    isTau: (id: string) => id === 'root',
    entry: async () => entry,
  };
  const members = new TauMembers({
    roots,
    file: join(folder, 'members.json'),
    catalog: async () => true,
  });
  await members.admit({
    sessionId: 'child',
    parentId: 'root',
    preset: 'tau',
    owned: true,
  });
  let touched = false;
  const runs = {
    ...roots,
    hold: async () => {
      touched = true;
      return undefined;
    },
  } as unknown as TauBoxes;
  const facade = memberBoxes(runs, members);
  entry.releasedAt = 'now';
  await assert.rejects(
    facade.hold('child', {kind: 'file', id: 'read'}),
    /released/,
  );
  assert.equal(touched, false);
});
