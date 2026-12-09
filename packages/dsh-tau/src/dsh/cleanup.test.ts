import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cleanupWork} from './cleanup.ts';

test('sealing revokes before job cleanup/drain and checks late jobs after idle', async () => {
  const events: string[] = [];
  await cleanupWork(
    {
      revoke: async () => {
        events.push('seal');
      },
      jobs: async () => {
        events.push('jobs');
        return false;
      },
      drain: async () => {
        events.push('drain');
      },
      idle: async () => {
        events.push('idle');
      },
    },
    true,
  );
  assert.deepEqual(events, ['seal', 'jobs', 'drain', 'idle', 'jobs']);
});

test('uncollected live jobs fail successful delivery even when cancellation succeeds', async () => {
  let sweeps = 0;
  await assert.rejects(
    cleanupWork(
      {
        revoke: async () => {},
        jobs: async () => ++sweeps === 2,
        drain: async () => {},
        idle: async () => {},
      },
      true,
    ),
    /live background jobs/,
  );
  assert.equal(sweeps, 2);
});

test('cleanup failures do not skip remaining cancellation and cleanup attempts', async () => {
  const events: string[] = [];
  await assert.rejects(
    cleanupWork(
      {
        revoke: async () => {
          events.push('close');
          throw new Error('persist failed');
        },
        jobs: async () => {
          events.push('jobs');
          return false;
        },
        drain: async () => {
          events.push('drain');
          throw new Error('drain failed');
        },
        idle: async () => {
          events.push('idle');
        },
      },
      false,
    ),
    /persist failed; drain failed/,
  );
  assert.deepEqual(events, ['close', 'jobs', 'drain', 'idle', 'jobs']);
});

test('whole-run cancellation may deliberately cancel live jobs without success delivery', async () => {
  await cleanupWork(
    {
      revoke: async () => {},
      jobs: async () => true,
      drain: async () => {},
      idle: async () => {},
    },
    false,
  );
});
