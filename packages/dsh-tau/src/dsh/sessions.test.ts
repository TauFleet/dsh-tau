import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Agent} from '@deepseek-ai/dsh-agent';
import type {SubagentRuntime} from '@deepseek-ai/dsh-subagent';
import {settle} from './sessions.ts';

/** An agent that is idle, whose log is at `seq.at`. */
function agentAt(seq: {at: number}): Agent {
  return {
    status: 'idle',
    whenIdle: async () => {},
    session: {
      get seq() {
        return seq.at;
      },
    },
  } as unknown as Agent;
}

test("a run's agent is settled once its subagents' work is done, and the end of a subagent's, which wakes it, has been seen", async () => {
  const seq = {at: 4};
  const rounds: Array<() => void> = [];
  // Each wait for the tree's work lasts until the test ends it.
  const subagents = {
    waitForTreeWork: () =>
      new Promise<boolean>(resolve => {
        rounds.push(() => resolve(rounds.length === 1));
      }),
  } as unknown as SubagentRuntime;
  let settled = false;
  const done = settle(
    agentAt(seq),
    subagents,
    new AbortController().signal,
  ).then(() => {
    settled = true;
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(rounds.length, 1);
  // A subagent ends, and its notice wakes the agent, whose log moves on.
  seq.at = 7;
  rounds[0]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled, false);
  assert.equal(rounds.length, 2);
  // Nothing of the tree's left.
  rounds[1]();
  await done;
  assert.equal(settled, true);
});

test('without subagents, an idle agent is settled', async () => {
  await settle(agentAt({at: 1}), undefined, new AbortController().signal);
});
