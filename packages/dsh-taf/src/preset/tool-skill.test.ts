import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import type {Agent} from '@deepseek-ai/dsh-agent';
import {MemorySessionDataService} from '@deepseek-ai/dsh-agent-loop-testkit';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import {ToolRuntime} from '@deepseek-ai/dsh-tools';
import {NativeToolRegistry} from '@deepseek-ai/dsh-tools/pipeline';
import * as tafToolSkill from './tool-skill.ts';

/** The skills of each run's TAF, by the run's session. */
const RUNS: Record<string, string[]> = {
  'session-skilled': ['greet'],
  'session-plain': [],
};

test('an agent has the skill tool from its first step on when its session is a run’s whose TAF has skills, and no other agent has it', async () => {
  const ctx = new Context();
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(ToolRuntime, {});
  ctx.tools.setRoot(new NativeToolRegistry());
  ctx.provide('agents', {} as Context['agents']);
  ctx.provide('skills', {} as Context['skills']);
  ctx.provide('workingDirectory', {});
  ctx.provide('tauRuns', {
    runOf: (sessionId: string) => (sessionId in RUNS ? sessionId : undefined),
    entry: async (run: string) => ({harness: {skills: RUNS[run]}}),
  } as unknown as Context['tauRuns']);
  await ctx.plugin(tafToolSkill, {});
  const toolsOf = async (sessionId: string): Promise<string[]> => {
    const agent = {session: {header: {id: sessionId}}} as unknown as Agent;
    // dsh takes a step's tools once every listener of the agent's making is
    // done, and before any of the step's own.
    await ctx.serial('agent/created', {agent, source: 'new'} as never);
    return ctx.tools.getAll(agent).map(({name}) => name);
  };
  assert.deepEqual(await toolsOf('session-skilled'), ['skill']);
  assert.deepEqual(await toolsOf('session-plain'), []);
  assert.deepEqual(await toolsOf('session-other'), []);
});
