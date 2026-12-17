/**
 * taf-primers, as a dsh plugin that dsh-taf's cordis.patch.yml mounts for
 * every session (docs/dsh-taf/primers/index.md): tau's primers as skills
 * (./primers.ts), `taf`, its TAF.md, what a TAF takes and what a run of one
 * promises, and `taf-dev`, its TAF_DEV.md, how to make one; and a
 * system-prompt section that says a session runs TAFs with the `tau` command,
 * in its bash, and points to the skills. A session that works on the host runs
 * them as the host does, through fleet's gateway, its runs the host's. The
 * section is the host's, so a session of any harness's run, in its box, has
 * it empty, which dsh leaves out, as dsh-tau's box-prompt hides the host's
 * skills from it: a TAF's session runs TAFs in its box, as its run's, which
 * the `taf` preset tells it of in their place (../preset/prompt.ts), and
 * another harness's has no `tau` command at all.
 * @module @sleepymug/dsh-taf/primers/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-skill';
import type {} from '@deepseek-ai/dsh-system-prompt';
import type {} from '@sleepymug/dsh-tau/services';
import {PRIMERS, pathOf, textOf} from './primers.ts';

export const name = 'taf-primers';
export const inject: string[] = ['systemPrompt', 'skills', 'tauRuns'];

/** The system prompt's section on TAFs, by its name. */
export const SECTION_NAME = 'taf:host';

/** What the system prompt says of TAFs, to a session on the host. */
export const SECTION: string =
  'You can run TAFs, agents packaged as directories, each in a container of its own, with the `tau` command in bash: ' +
  '`tau usage ./<dir>` shows what one takes, and `tau run ./<dir> name=value …` runs it, waits for it, and prints its result as JSON; ' +
  '`tau agents` lists the agents you can run by name, as `tau run <agent> …`. ' +
  'Its outputs go to your paths, so give them where you may write. ' +
  'For more, several runs or calls made from data, write a script on its SDK, `@sleepymug/tau`, and run it with `tau exec <script>`. ' +
  'Load the `taf` skill before you run one, and the `taf-dev` skill before you make or change one.';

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
  const runs = ctx.tauRuns;
  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: ctx.systemPrompt.getSectionOrder('TOOL_SUBAGENT') + 50,
    text: ({agent}) => {
      const sessionId = agent?.session.header.id;
      return sessionId !== undefined && runs.runOf(sessionId) !== undefined
        ? ''
        : SECTION;
    },
  });
}
