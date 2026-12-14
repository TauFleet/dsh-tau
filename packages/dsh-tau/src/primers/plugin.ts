/**
 * tau-primers, as a dsh plugin that dsh-tau's cordis.patch.yml mounts for
 * every session (docs/dsh-tau/primers/index.md): tau's primers as skills
 * (./primers.ts), `tau`, its TAU.md, what a tau takes and what a run of one
 * promises, and `tau-dev`, its TAU_DEV.md, how to make one; and a
 * system-prompt section that says a session runs TAUs with the `tau` command,
 * in its bash, and points to the skills. A session that works on the host runs
 * them as the host does, through fleet's gateway, its runs the host's; a
 * tau's session, in its box, as its run's, which the `tau` preset tells it of
 * in their place, leaving the section out (../preset/prompt.ts); the skills
 * are the host's, which dsh-arun's box-prompt hides from it.
 * @module @sleepymug/dsh-tau/primers/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-skill';
import type {} from '@deepseek-ai/dsh-system-prompt';
import {PRIMERS, pathOf, textOf} from './primers.ts';

export const name = 'tau-primers';
export const inject: string[] = ['systemPrompt', 'skills'];

/** The system prompt's section on TAUs, by its name. */
export const SECTION_NAME = 'tau:host';

/** What the system prompt says of TAUs, to a session on the host. */
export const SECTION: string =
  'You can run TAUs, agents packaged as directories, each in a container of its own, with the `tau` command in bash: ' +
  '`tau usage ./<dir>` shows what one takes, and `tau run ./<dir> name=value …` runs it, waits for it, and prints its result as JSON; ' +
  '`tau agents` lists the agents you can run by name, as `tau run <agent> …`. ' +
  'Its outputs go to your paths, so give them where you may write. ' +
  'For more, several runs or calls made from data, write a script on its SDK, `@sleepymug/tau`, and run it with `tau exec <script>`. ' +
  'Load the `tau` skill before you run one, and the `tau-dev` skill before you make or change one.';

export function apply(ctx: Context): void {
  for (const primer of PRIMERS) {
    ctx.skills.register({
      name: primer.name,
      description: primer.description,
      source: 'bundled',
      path: pathOf(primer),
      content: textOf(primer),
    });
  }
  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: ctx.systemPrompt.getSectionOrder('TOOL_SUBAGENT') + 50,
    text: SECTION,
  });
}
