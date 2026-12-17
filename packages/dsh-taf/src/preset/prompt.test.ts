import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import type {AssembleContext} from '@deepseek-ai/dsh-system-prompt';
import * as tafPrompt from './prompt.ts';

const SESSION = 'session-00000000-0000-4000-8000-000000000000';

/** A context with the prompt plugin. */
async function prompted(): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(tafPrompt);
  return ctx;
}

test("a TAF's run's prompt says where the TAF's own directory and tau's primers are, and that the box's tau command runs TAFs, and not how the host runs them", async () => {
  const ctx = await prompted();
  ctx.systemPrompt.section({
    name: 'taf:host',
    order: ctx.systemPrompt.getSectionOrder('TOOL_SUBAGENT'),
    text: 'Run TAFs with `tau run` in bash.',
  });
  const {sections} = await ctx.systemPrompt.assemble({
    agent: {session: {header: {id: SESSION}}},
  } as unknown as AssembleContext);
  const names = sections.map(section => section.name);
  assert.ok(!names.includes('taf:host'));
  const where = sections.find(section => section.name === 'taf:where')?.text;
  assert.equal(where, tafPrompt.WHERE);
  assert.match(
    tafPrompt.WHERE,
    /^The TAF's own directory, \/taf\/self, holds its taf\.json .* Before you run a TAF, read \/taf\/TAF\.md, .*; before you make or change one, \/taf\/TAF_DEV\.md\. Among your container's services is `taf`, whose command, `tau`, runs TAFs\.$/u,
  );
});
