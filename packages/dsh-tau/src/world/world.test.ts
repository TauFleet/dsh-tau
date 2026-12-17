import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import type {FileSystem} from '@deepseek-ai/dsh-fs';
import type {SessionId} from '@deepseek-ai/dsh-session';
import type {SpillStore} from '@deepseek-ai/dsh-spill';
import type {SubprocessRuntime} from '@deepseek-ai/dsh-subprocess';
import type {Runs} from '../runs/runs.ts';
import {BoxFileSystem} from './box-fs.ts';
import {BoxSubprocessRuntime} from './box-subprocess.ts';
import {WorldSpillStore} from './spill.ts';

const RUN = 'session-00000000-0000-4000-8000-000000000000';
const OTHER = 'session-11111111-1111-4111-8111-111111111111';

/** A temporary folder, removed after the test. */
async function folder(t: {
  after(fn: () => Promise<void>): void;
}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'arun-world-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

/**
 * A context with the runs, whose one run's session is `RUN`, which no box
 * serves, so that a test sees what is refused before a box is asked; and no
 * turn of any agent.
 */
function world(): Context {
  const ctx = new Context();
  ctx.provide('arunRuns', {
    runOf: (sessionId: string) => (sessionId === RUN ? sessionId : undefined),
    hold: () => Promise.reject(new Error('no box here')),
  } as unknown as Runs);
  ctx.provide('agents', {
    currentInitiator: () => undefined,
    get: () => undefined,
  } as unknown as Context['agents']);
  return ctx;
}

test("a box's file system and subprocess runtime have nothing for a session that is not a run's", async () => {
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
    /runs only the processes of a run's session/u,
  );
  await assert.rejects(
    subprocess.resolveExecutable('true'),
    /runs only the processes of a run's session/u,
  );
});

test("arun-spill saves another session's spill with dsh's local store, and none of a run's session", async t => {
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
    spill(RUN),
    /is a run's session, whose files are its box's/u,
  );
  const saved = await spill(OTHER);
  assert.ok(String(saved.locator).startsWith(join(root, 'spill')));
  assert.equal(await readFile(String(saved.locator), 'utf8'), 'a lot\n');
});
