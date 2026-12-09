import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {ToolRuntime} from '@deepseek-ai/dsh-tools';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import {waitForWork, apply, inject, name} from './wait.ts';

const SIGNAL = new AbortController().signal;

test('the wait tool registers with the pinned native schema runtime', async () => {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(ToolRuntime, {});
  ctx.provide('subagents', {
    waitForChildren: async () => false,
  } as unknown as Context['subagents']);
  ctx.provide('tauBoxes', {
    rootOf: () => 'root',
  } as unknown as Context['tauBoxes']);
  await ctx.plugin({name, inject, apply});
  assert.ok(ctx.tools.schemas().some(tool => tool.name === 'wait_agent'));
});

test('invalid timeout bounds fail before joining collaborators', async () => {
  for (const timeout of [0, -1, 1.5, 3600001, NaN]) {
    await assert.rejects(
      waitForWork(async () => false, timeout, SIGNAL),
      /timeout_ms/u,
    );
  }
});

test('native child joining completes a wait without a timeout', async () => {
  assert.deepEqual(await waitForWork(async () => true, 1000, SIGNAL), {
    timedOut: false,
  });
  assert.deepEqual(await waitForWork(async () => false, 1000, SIGNAL), {
    timedOut: false,
  });
});

test('wait expiration does not cancel the independent child join', async () => {
  const child = Promise.withResolvers<boolean>();
  assert.deepEqual(await waitForWork(() => child.promise, 1, SIGNAL), {
    timedOut: true,
  });
  child.resolve(true);
  assert.equal(await child.promise, true);
});

test('caller cancellation and child failures are not reported as timeouts', async () => {
  const cancel = new AbortController();
  const child = Promise.withResolvers<boolean>();
  const wait = waitForWork(() => child.promise, 1000, cancel.signal);
  cancel.abort(new Error('cancelled caller'));
  await assert.rejects(wait, /cancelled caller/u);
  child.resolve(true);
  await assert.rejects(
    waitForWork(
      async () => {
        throw new Error('join failed');
      },
      1000,
      SIGNAL,
    ),
    /join failed/u,
  );
});
