/**
 * taf-prompt, what the system prompt of a TAF's run's session says of TAFs, as
 * a dsh plugin that dsh-taf's `taf` agent preset mounts, after dsh-arun's
 * box-prompt, which says where the model works, how its run ends and what its
 * files are: that the TAF's own directory is /taf/self (../taf/layout.ts);
 * where tau's TAF.md and TAF_DEV.md are, and when to read each; and that the
 * box's `tau` command runs TAFs. It leaves out dsh-taf's section on running
 * TAFs from the host, which the host's sessions have (../primers/plugin.ts).
 * The skills of tau's primers, which every session has (../primers/primers.ts),
 * are the host's, which dsh-arun's box-prompt hides: a TAF's session reads the
 * primers in its box.
 * @module @sleepymug/dsh-taf/preset/prompt
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {PromptPresentation} from '@deepseek-ai/dsh-system-prompt';
import {DEV_PRIMER, PRIMER, SELF} from '../taf/layout.ts';
import {SECTION_NAME as HOST_TAF_SECTION} from '../primers/plugin.ts';

export const name = 'taf-prompt';
export const inject: string[] = ['systemPrompt'];

/** The section of what a TAF's run's session is told of TAFs, by its name. */
export const SECTION_NAME = 'taf:where';

/**
 * What a TAF's run's session is told of TAFs, after where it works: the TAF's
 * own directory, tau's primers, and when to read each; and the box's `tau`
 * command, which the box's README says more of.
 */
export const WHERE: string =
  `The TAF's own directory, ${SELF}, holds its taf.json and what else it brings: read it, but do not change it. ` +
  `Before you run a TAF, read ${PRIMER}, which says what a TAF takes, and what a run of one promises; before you make or ` +
  `change one, ${DEV_PRIMER}. Among your container's services is \`taf\`, whose command, \`tau\`, runs TAFs.`;

/**
 * The prompt of a session, as dsh assembled it, for a TAF's run: dsh-taf's
 * section on running TAFs from the host left out.
 */
export function forTaf(assembly: PromptPresentation): PromptPresentation {
  return {
    ...assembly,
    sections: assembly.sections.filter(
      section => section.name !== HOST_TAF_SECTION,
    ),
  };
}

export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 2,
    text: WHERE,
  });
  ctx.on(
    'system-prompt/assemble',
    async (_assembly, _context, next) => forTaf(await next()),
    {prepend: true},
  );
}
