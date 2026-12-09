import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import type {Entry} from '../tau/registry.ts';
import {TauMembers} from './members.ts';

/** A complete root entry for the membership-only fake backend. */
function rootEntry(sessionId: string): Entry {
  return {
    sessionId,
    box: 'box',
    title: 'task',
    project: '/project',
    prompt: '',
    promptRequestId: 'request',
    files: {},
    cwd: '/tau/workspace',
    createdAt: 'now',
  };
}

/** Isolated store with two independent roots and a native catalog. */
async function fixture(t: {after: (fn: () => Promise<void>) => void}) {
  const dir = await mkdtemp(join(tmpdir(), 'tau-members-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const entries = new Map<string, Entry>([
    ['root-a', rootEntry('root-a')],
    ['root-b', rootEntry('root-b')],
  ]);
  const edges = new Set<string>();
  const deps = {
    roots: {
      isTau: (id: string) => entries.has(id),
      entry: async (id: string) => {
        const entry = entries.get(id);
        if (entry === undefined) throw new Error('missing root');
        return entry;
      },
    },
    file: join(dir, 'members.json'),
    catalog: async (parent: string, child: string) =>
      edges.has(`${parent}/${child}`),
  };
  const members = new TauMembers(deps);
  await members.load();
  const admit = (sessionId: string, parentId = 'root-a') =>
    members.admit({sessionId, parentId, preset: 'tau', owned: true});
  return {members, deps, entries, edges, admit};
}

test('fresh child and grandchild share a root but never become root entries', async t => {
  const f = await fixture(t);
  await f.admit('child');
  await f.admit('grandchild', 'child');
  assert.equal(f.members.rootOf('child'), 'root-a');
  assert.equal(f.members.rootOf('grandchild'), 'root-a');
  assert.equal(f.deps.roots.isTau('child'), false);
  assert.equal(f.members.rootOf('root-b'), 'root-b');
});

test('reject ownership forgery, explicit preset escape and rebinding across roots', async t => {
  const f = await fixture(t);
  await assert.rejects(
    f.members.admit({
      sessionId: 'fake',
      parentId: 'root-a',
      preset: 'tau',
      owned: false,
    }),
    /ownership/,
  );
  await assert.rejects(
    f.members.admit({
      sessionId: 'escape',
      parentId: 'root-a',
      preset: 'standard',
      owned: true,
    }),
    /preset escape/,
  );
  await f.admit('child');
  await assert.rejects(f.admit('child', 'root-b'), /already exists/);
  assert.equal(f.members.rootOf('child'), 'root-a');
  await assert.rejects(f.admit('root-b'), /ownership/);
});

test('restart requires native catalogs for every edge, without live historical parents', async t => {
  const f = await fixture(t);
  await f.admit('child');
  await f.admit('grandchild', 'child');
  const later = new TauMembers(f.deps);
  await later.load();
  assert.equal(later.rootOf('grandchild'), undefined);
  await assert.rejects(later.restore('grandchild', 'tau'), /catalog/);
  f.edges.add('child/grandchild');
  await assert.rejects(later.restore('grandchild', 'tau'), /catalog/);
  f.edges.add('root-a/child');
  await later.restore('grandchild', 'tau');
  assert.equal(later.rootOf('grandchild'), 'root-a');
  assert.equal(later.rootOf('child'), undefined);
  await assert.rejects(
    later.restore('grandchild', 'standard'),
    /preset escape/,
  );
});

test('a fork-like unknown id cannot inherit another session membership', async t => {
  const f = await fixture(t);
  await f.admit('child');
  await assert.rejects(f.members.restore('copied-child', 'tau'), /no saved/);
  assert.equal(f.members.rootOf('copied-child'), undefined);
});

test('sealing immediately blocks all new access and persists across restart', async t => {
  const f = await fixture(t);
  await f.admit('child');
  const sealing = f.members.seal('root-a');
  assert.equal(f.members.rootOf('root-a'), undefined);
  assert.equal(f.members.rootOf('child'), undefined);
  assert.equal(f.members.rootOf('root-b'), 'root-b');
  await sealing;
  await assert.rejects(f.admit('late'), /active environment/);
  const later = new TauMembers(f.deps);
  await later.load();
  assert.equal(later.state('root-a'), 'sealing');
  await assert.rejects(later.restore('child', 'tau'), /closing/);
  await later.close('root-a');
  await later.seal('root-a');
  assert.equal(later.state('root-a'), 'closed');
  const saved = JSON.parse(await readFile(f.deps.file, 'utf8')) as {
    version: number;
  };
  assert.equal(saved.version, 1);
});

test('ended, released, archived and missing roots reject restoration/admission', async t => {
  const f = await fixture(t);
  await f.admit('child');
  f.edges.add('root-a/child');
  for (const change of [
    {ended: {at: '', result: {ok: true, text: ''}}},
    {releasedAt: 'now'},
    {archivedAt: 'now'},
  ]) {
    f.entries.set('root-a', {...rootEntry('root-a'), ...change});
    await assert.rejects(
      f.members.restore('child', 'tau'),
      /ended, been released or archived/,
    );
    await assert.rejects(f.admit('late'), /ended, been released or archived/);
  }
  f.entries.delete('root-a');
  assert.equal(f.members.rootOf('child'), undefined);
  await assert.rejects(f.members.restore('child', 'tau'), /unavailable/);
});

test('worker teardown evidence survives job removal, sealing and restart without tainting another root', async t => {
  const f = await fixture(t);
  await f.admit('child');
  const saved = f.members.recordTeardown('child', 'bash-lost', false);
  await f.members.seal('root-a');
  await saved;
  await assert.rejects(
    f.members.assertComplete('root-a'),
    /lost background work.*bash-lost/,
  );
  await f.members.assertComplete('root-b');
  const later = new TauMembers(f.deps);
  await later.load();
  await assert.rejects(later.assertComplete('root-a'), /bash-lost/);
  await later.assertComplete('root-b');
});

test('teardown during seal/drain is still retained; foreign and unowned jobs do not bind', async t => {
  const f = await fixture(t);
  await f.admit('child');
  await f.members.recordTeardown('foreign', 'ignored', false);
  await f.members.assertComplete('root-a');
  await f.members.seal('root-a');
  await f.members.recordTeardown('child', 'drain-lost', true);
  await assert.rejects(f.members.assertComplete('root-a'), /drain-lost/);
  await f.members.close('root-a');
  assert.equal(f.members.state('root-a'), 'closed');
});
