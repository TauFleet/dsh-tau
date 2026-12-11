import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {Context} from '@deepseek-ai/cordis';
import {SkillRegistry} from '@deepseek-ai/dsh-skill';
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt';
import {SECTION, SECTION_NAME, apply} from './plugin.ts';

test("tau's primers are skills, TAU.md as tau and TAU_DEV.md as tau-dev, each followed by dsh-tau's addition, which the prompt points to, with the tau command", async () => {
  const ctx = new Context();
  await ctx.plugin(SystemPrompt, {});
  await ctx.plugin(SkillRegistry, {});
  apply(ctx);
  for (const [name, file] of [
    ['tau', 'TAU.md'],
    ['tau-dev', 'TAU_DEV.md'],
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
    assert.match(skill.content, /\n## On dsh-tau\n/u);
    assert.ok(skill.invocation.modelInvocable);
  }
  assert.equal(
    (await ctx.systemPrompt.assemble()).sections.find(
      section => section.name === SECTION_NAME,
    )?.text,
    SECTION,
  );
  assert.match(SECTION, /`tau run \.\/<dir> name=value …`/u);
  assert.match(SECTION, /`tau` skill .* `tau-dev` skill/u);
});
