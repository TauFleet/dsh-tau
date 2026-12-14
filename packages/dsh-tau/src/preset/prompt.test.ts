import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {bindScopeParent, createScope} from '@deepseek-ai/dsh-scope';
import {SkillRegistry, isModelInvocable} from '@deepseek-ai/dsh-skill';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import type {
  AssembleContext,
  PromptAssembly,
} from '@deepseek-ai/dsh-system-prompt';
import * as tauPrompt from './prompt.ts';

const SESSION = 'session-00000000-0000-4000-8000-000000000000';

/**
 * A context with the prompt plugin, and the one TAU's run's session `SESSION`,
 * whose TAU has `skills`.
 */
async function prompted(skills: string[] = []): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  ctx.provide('arunRuns', {
    isRun: (sessionId: string) => sessionId === SESSION,
    entry: async () => ({harness: {skills}}),
  } as unknown as Context['arunRuns']);
  await ctx.plugin(tauPrompt);
  return ctx;
}

test("a TAU's run's prompt says where the TAU's own directory and tau's primers are, and that the box's tau command runs TAUs, and not how the host runs them", async () => {
  const ctx = await prompted();
  ctx.systemPrompt.section({
    name: 'tau:host',
    order: ctx.systemPrompt.getSectionOrder('TOOL_SUBAGENT'),
    text: 'Run TAUs with `tau run` in bash.',
  });
  const {sections} = await ctx.systemPrompt.assemble({
    agent: {session: {header: {id: SESSION}}},
  } as unknown as AssembleContext);
  const names = sections.map(section => section.name);
  assert.ok(!names.includes('tau:host'));
  const where = sections.find(section => section.name === 'tau:where')?.text;
  assert.equal(where, tauPrompt.WHERE);
  assert.match(
    tauPrompt.WHERE,
    /^The TAU's own directory, \/tau\/self, holds its tau\.json .* Before you run a TAU, read \/tau\/TAU\.md, .*; before you make or change one, \/tau\/TAU_DEV\.md\. Among your container's services is `tau`, whose command runs TAUs\.$/u,
  );
});

test('the skill tool is hidden from a session whose TAU has no skills', () => {
  const tool = (name: string): PromptAssembly['tools'][number] => ({
    name,
    description: `dsh's ${name}.`,
    parameters: {type: 'object', properties: {}},
  });
  const assembly: PromptAssembly = {
    sections: [],
    contexts: [],
    variables: {},
    tools: [tool('bash'), tool('skill')],
  };
  assert.deepEqual(
    tauPrompt.forTau(assembly, {skills: []}).tools.map(({name}) => name),
    ['bash'],
  );
  assert.deepEqual(
    tauPrompt.forTau(assembly, {skills: ['greet']}).tools.map(({name}) => name),
    ['bash', 'skill'],
  );
});

test("the preset shadows the skills of tau's primers, which the host has, for its agents alone, which cannot load them", async () => {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  ctx.provide('arunRuns', {
    isRun: () => true,
    entry: async () => ({harness: {skills: []}}),
  } as unknown as Context['arunRuns']);
  ctx.skills.register({
    name: 'tau',
    description: 'TAU.md.',
    source: 'bundled',
    content: '# TAU',
  });
  ctx.skills.register({
    name: 'tau-dev',
    description: 'TAU_DEV.md.',
    source: 'bundled',
    content: '# Making a TAU',
  });
  const preset = {preset: 'tau'};
  await createScope(ctx, preset).ctx.plugin(tauPrompt);
  const agent = {agent: "a TAU's"};
  bindScopeParent(agent, preset);
  const invocable = async (scope: object): Promise<string[]> =>
    (await ctx.skills.list({scope}))
      .filter(isModelInvocable)
      .map(({name}) => name);
  assert.deepEqual(await invocable(agent), []);
  assert.deepEqual(await invocable({agent: 'another'}), ['tau', 'tau-dev']);
});
