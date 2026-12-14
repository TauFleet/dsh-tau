import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import type {AssembleContext} from '@deepseek-ai/dsh-system-prompt';
import * as tauPrompt from './prompt.ts';

const SESSION = 'session-00000000-0000-4000-8000-000000000000';

/** A context with the prompt plugin. */
async function prompted(): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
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
