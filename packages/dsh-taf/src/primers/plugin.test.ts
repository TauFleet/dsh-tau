import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {Context} from '@deepseek-ai/cordis';
import {MemorySessionDataService} from '@deepseek-ai/dsh-agent-loop-testkit';
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection';
import {SkillRegistry} from '@deepseek-ai/dsh-skill';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import type {AssembleContext} from '@deepseek-ai/dsh-system-prompt';
import {SECTION, SECTION_NAME, apply} from './plugin.ts';

/** A run's session, of any harness's run. */
const RUN_SESSION = 'session-00000000-0000-4000-8000-000000000000';

/** A context with the plugin, and the one run's session `RUN_SESSION`. */
async function primed(): Promise<Context> {
  const ctx = new Context();
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  ctx.provide('tauRuns', {
    runOf: (sessionId: string) =>
      sessionId === RUN_SESSION ? sessionId : undefined,
  } as unknown as Context['tauRuns']);
  apply(ctx);
  return ctx;
}

/** The text of the section on TAFs in the prompt of `sessionId`'s agent. */
async function sectionOf(
  ctx: Context,
  sessionId: string,
): Promise<string | undefined> {
  const {sections} = await ctx.systemPrompt.assemble({
    agent: {session: {header: {id: sessionId}}},
  } as unknown as AssembleContext);
  return sections.find(section => section.name === SECTION_NAME)?.text;
}

test("tau's primers are skills, TAF.md as taf and TAF_DEV.md as taf-dev, each followed by dsh-taf's addition, which the prompt points to, with the tau command", async () => {
  const ctx = await primed();
  for (const [name, file] of [
    ['taf', 'TAF.md'],
    ['taf-dev', 'TAF_DEV.md'],
  ] as const) {
    const skill = await ctx.skills.get(name);
    assert.equal(
      skill?.content,
      (await readFile(
        fileURLToPath(import.meta.resolve(`@sleepymug/tau/${file}`)),
        'utf8',
      )) +
        (await readFile(
          new URL(`../../primers/${file}`, import.meta.url),
          'utf8',
        )),
    );
    assert.match(skill.content, /\n## On dsh-taf\n/u);
    assert.ok(skill.invocation.modelInvocable);
  }
  assert.equal(
    await sectionOf(ctx, 'session-11111111-1111-4111-8111-111111111111'),
    SECTION,
  );
  assert.match(SECTION, /`tau run \.\/<dir> name=value …`/u);
  assert.match(SECTION, /`taf` skill .* `taf-dev` skill/u);
});

test("the section on running TAFs from the host is empty in a run's session, of whatever harness, which runs in its box", async () => {
  assert.equal(await sectionOf(await primed(), RUN_SESSION), '');
});
