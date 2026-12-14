import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Context} from '@deepseek-ai/cordis';
import type {ToolActivationContext} from '@deepseek-ai/dsh-tools';
import {hasSkills} from './tool-skill.ts';

const SESSION = 'session-00000000-0000-4000-8000-000000000000';

/** A step of `session`'s, as dsh checks a tool's condition for it. */
function stepOf(session: string): ToolActivationContext {
  return {
    agent: {session: {header: {id: session}}},
  } as unknown as ToolActivationContext;
}

/** The runs, with the one run's session `SESSION`, whose TAU has `skills`. */
function runsWith(
  skills: string[],
): Pick<Context['arunRuns'], 'runOf' | 'entry'> {
  return {
    runOf: (sessionId: string) =>
      sessionId === SESSION ? sessionId : undefined,
    entry: async () => ({harness: {skills}}),
  } as unknown as Pick<Context['arunRuns'], 'runOf' | 'entry'>;
}

test('the skill tool is offered to a session whose TAU has skills, and to no other', async () => {
  assert.equal(await hasSkills(runsWith(['greet']))(stepOf(SESSION)), true);
  assert.equal(await hasSkills(runsWith([]))(stepOf(SESSION)), false);
  assert.equal(
    await hasSkills(runsWith(['greet']))(stepOf('session-other')),
    false,
  );
});
