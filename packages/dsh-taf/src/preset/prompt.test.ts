import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Context} from '@deepseek-ai/cordis';
import {MemorySessionDataService} from '@deepseek-ai/dsh-agent-loop-testkit';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import type {AssembleContext} from '@deepseek-ai/dsh-system-prompt';
import * as tafPrompt from './prompt.ts';

const SESSION = 'session-00000000-0000-4000-8000-000000000000';

/** A context with the prompt plugin. */
async function prompted(): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(tafPrompt);
  return ctx;
}

test("a TAF's run's prompt says where the TAF's own directory and tau's primers are, and that the box's tau command runs TAFs", async () => {
  const ctx = await prompted();
  const {sections} = await ctx.systemPrompt.assemble({
    agent: {session: {header: {id: SESSION}}},
  } as unknown as AssembleContext);
  const where = sections.find(section => section.name === 'taf:where')?.text;
  assert.equal(where, tafPrompt.WHERE);
  assert.match(
    tafPrompt.WHERE,
    /^The TAF's own directory, \/taf\/self, holds its taf\.json .* Before you run a TAF, read \/taf\/TAF\.md, .*; before you make or change one, \/taf\/TAF_DEV\.md\. Among your container's services is `taf`, whose command, `tau`, runs TAFs\.$/u,
  );
});
