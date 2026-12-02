import assert from 'node:assert/strict';
import {test} from 'node:test';
import {manualPlatform} from '../platform.test.util.ts';
import {Reaper} from './reaper.ts';

/** Let what is queued run. */
function settled(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

test('the reaper sweeps as it starts and every interval, at the time of each, until it stops', async () => {
  const platform = manualPlatform();
  const sweeps: number[] = [];
  const reaper = new Reaper({
    reap: async now => {
      sweeps.push(now.getTime());
    },
    platform,
    intervalMs: 1000,
  });
  reaper.start();
  await settled();
  assert.deepEqual(sweeps, [0]);
  platform.advance(999);
  await settled();
  assert.deepEqual(sweeps, [0]);
  platform.advance(1);
  await settled();
  platform.advance(1000);
  await settled();
  assert.deepEqual(sweeps, [0, 1000, 2000]);
  await reaper.stop();
  platform.advance(5000);
  await settled();
  assert.deepEqual(sweeps, [0, 1000, 2000]);
});

test('a sweep that fails is logged, and the next goes on', async () => {
  const platform = manualPlatform();
  let sweeps = 0;
  const reaper = new Reaper({
    reap: async () => {
      sweeps++;
      if (sweeps === 1) throw new Error('registry unreadable');
    },
    platform,
    intervalMs: 1000,
  });
  reaper.start();
  await settled();
  platform.advance(1000);
  await settled();
  assert.equal(sweeps, 2);
  assert.deepEqual(platform.logged, [
    "the reaper's sweep failed: registry unreadable",
  ]);
  await reaper.stop();
});
