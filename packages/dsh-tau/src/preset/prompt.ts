/**
 * tau-prompt, what the system prompt of a TAU's run's session says of TAUs, as
 * a dsh plugin that dsh-tau's `tau` agent preset mounts, after dsh-arun's
 * box-prompt, which says where the model works, how its run ends and what its
 * files are: that the TAU's own directory is /tau/self (../tau/layout.ts);
 * where tau's TAU.md and TAU_DEV.md are, and when to read each; and that the
 * box's `tau` command runs TAUs. It leaves out dsh-tau's section on running
 * TAUs from the host, which the host's sessions have (../primers/plugin.ts),
 * and hides the skill tool from a session whose TAU has no skills. And it
 * shadows the skills of tau's primers, which every session has
 * (../primers/primers.ts), with skills the model cannot load: a TAU's session
 * reads the primers in its box.
 * @module @sleepymug/dsh-tau/preset/prompt
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-skill';
import type {PromptAssembly} from '@deepseek-ai/dsh-system-prompt';
import type {} from '@sleepymug/dsh-arun/services';
import type {TauPlan} from '../tau/admission.ts';
import {DEV_PRIMER, PRIMER, SELF} from '../tau/layout.ts';
import {SECTION_NAME as HOST_TAU_SECTION} from '../primers/plugin.ts';
import {PRIMERS} from '../primers/primers.ts';

export const name = 'tau-prompt';
export const inject: string[] = ['systemPrompt', 'arunRuns', 'skills'];

/** The section of what a TAU's run's session is told of TAUs, by its name. */
export const SECTION_NAME = 'tau:where';

/**
 * What a TAU's run's session is told of TAUs, after where it works: the TAU's
 * own directory, tau's primers, and when to read each; and the box's `tau`
 * command, which the box's README says more of.
 */
export const WHERE: string =
  `The TAU's own directory, ${SELF}, holds its tau.json and what else it brings: read it, but do not change it. ` +
  `Before you run a TAU, read ${PRIMER}, which says what a TAU takes, and what a run of one promises; before you make or ` +
  `change one, ${DEV_PRIMER}. Among your container's services is \`tau\`, whose command runs TAUs.`;

/**
 * The prompt of a session, as dsh assembled it, for a TAU's run: dsh-tau's
 * section on running TAUs from the host left out, and the skill tool hidden
 * from a session whose TAU has no skills.
 */
export function forTau(
  assembly: PromptAssembly,
  plan: Pick<TauPlan, 'skills'> | undefined,
): PromptAssembly {
  return {
    ...assembly,
    sections: assembly.sections.filter(
      section => section.name !== HOST_TAU_SECTION,
    ),
    tools: assembly.tools.filter(
      tool =>
        tool.name !== 'skill' || plan === undefined || plan.skills.length > 0,
    ),
  };
}

export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: SECTION_NAME,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX') + 2,
    text: WHERE,
  });
  const runs = ctx.arunRuns;
  ctx.on(
    'system-prompt/assemble',
    async (_assembly, {agent}, next) => {
      const assembly = await next();
      const sessionId = agent?.session.header.id;
      if (sessionId === undefined || !runs.isRun(sessionId)) {
        return forTau(assembly, undefined);
      }
      const {harness} = await runs.entry(sessionId);
      return forTau(assembly, harness as TauPlan);
    },
    {prepend: true},
  );
  // In the preset's layer, so they win over the host's, for its agents alone.
  for (const {name, description} of PRIMERS) {
    ctx.skills.register({
      name,
      description,
      source: 'runtime',
      content: '',
      invocation: {modelInvocable: false, userInvocable: false},
    });
  }
}
