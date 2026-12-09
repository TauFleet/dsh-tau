import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {FsTargetKey, type FileSystem} from '@deepseek-ai/dsh-fs';
import type {SessionId} from '@deepseek-ai/dsh-session';
import type {SpillStore} from '@deepseek-ai/dsh-spill';
import type {SubprocessRuntime} from '@deepseek-ai/dsh-subprocess';
import type {TauRuns} from '../tau/runs.ts';
import {BoxFileSystem} from './box-fs.ts';
import {BoxSubprocessRuntime} from './box-subprocess.ts';
import {WorldSpillStore} from './spill.ts';

const TAU = 'session-00000000-0000-4000-8000-000000000000';
const OTHER = 'session-11111111-1111-4111-8111-111111111111';

/** A temporary folder, removed after the test. */
async function folder(t: {
  after(fn: () => Promise<void>): void;
}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tau-world-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

/**
 * A context with the runs, whose one tau's session is `TAU`, which no box
 * serves, so that a test sees what is refused before a box is asked; and no
 * turn of any agent.
 */
function world(initiator?: () => string | undefined): Context {
  const ctx = new Context();
  ctx.provide('tauBoxes', {
    isTau: (sessionId: string) => sessionId === TAU,
    rootOf: (sessionId: string) => (sessionId === TAU ? TAU : undefined),
    hold: () => Promise.reject(new Error('no box here')),
  } as unknown as TauRuns);
  ctx.provide('tauMembers', {
    associatedRoot: (sessionId: string) =>
      sessionId === TAU ? TAU : undefined,
  } as unknown as Context['tauMembers']);
  ctx.provide('agents', {
    currentInitiator: () => {
      const id = initiator?.();
      return id === undefined ? undefined : {session: {header: {id}}};
    },
    get: () => undefined,
  } as unknown as Context['agents']);
  return ctx;
}

test("a box's file system and subprocess runtime have nothing for a session that is not a tau's", async () => {
  const ctx = world();
  await ctx.plugin(BoxFileSystem);
  await ctx.plugin(BoxSubprocessRuntime);
  const fs = ctx.get('fs') as FileSystem;
  await assert.rejects(fs.resolve('/etc/hostname'), {code: 'FS_NOT_FOUND'});
  assert.equal(fs.sandboxMode, undefined);
  const subprocess = ctx.get('subprocess') as SubprocessRuntime;
  assert.throws(
    () =>
      subprocess.spawn({
        argv: ['true'],
        cwd: '/',
        graceMs: 0,
        stdio: {
          stdin: 'ignore',
          stdout: {maxBytes: 1024},
          stderr: {maxBytes: 1024},
        },
      }),
    /runs only the processes of a tau's session/u,
  );
  await assert.rejects(
    subprocess.resolveExecutable('true'),
    /runs only the processes of a tau's session/u,
  );
});

test('a file target cannot grant access to a foreign or unbound session', async () => {
  let caller: string | undefined = TAU;
  const ctx = world(() => caller);
  await ctx.plugin(BoxFileSystem);
  const fs = ctx.get('fs') as FileSystem;
  const target = (session: string) => ({
    targetKey: FsTargetKey(`tau-box://${session}/etc/hostname`),
    displayPath: '/etc/hostname',
  });
  await assert.rejects(fs.readText(target(OTHER)), {code: 'FS_NOT_FOUND'});
  // A valid target reaches the caller's box, never the host filesystem.
  await assert.rejects(fs.readText(target(TAU)), /no box here/u);
  caller = undefined;
  await assert.rejects(fs.readText(target(TAU)), {code: 'FS_NOT_FOUND'});
});

test("tau-world-spill saves another session's spill with dsh's local store, and none of a tau's session", async t => {
  const root = await folder(t);
  const ctx = world();
  await ctx.plugin(WorldSpillStore, {
    root: join(root, 'spill'),
    cleanupPeriodDays: 0,
  });
  const store = ctx.get('spillStore') as SpillStore;
  const spill = (sessionId: string): ReturnType<SpillStore['saveText']> =>
    store.saveText({
      owner: {sessionId: sessionId as SessionId},
      source: {
        kind: 'tool',
        toolName: 'bash',
        callId: 'call' as never,
        label: 'result',
      },
      suggestedName: 'bash.txt',
      content: 'a lot\n',
    });
  await assert.rejects(
    spill(TAU),
    /is a tau's session, whose files are its box's/u,
  );
  const saved = await spill(OTHER);
  assert.ok(String(saved.locator).startsWith(join(root, 'spill')));
  assert.equal(await readFile(String(saved.locator), 'utf8'), 'a lot\n');
});
