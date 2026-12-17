/**
 * taf-tool-skill, dsh's tool-skill as dsh-taf's `taf` agent preset mounts it:
 * the catalog of the TAF's skills, and the tool that loads one, offered only
 * to a session whose TAF has skills. A tool's declaration is its provider's,
 * so this plugin is tool-skill, whose `skill` it registers with a condition
 * of its own, which dsh checks each step: the session is a run's, or a
 * member's of one, and its TAF has skills (../taf/admission.ts).
 * @module @sleepymug/dsh-taf/preset/tool-skill
 */

import type {Context} from '@deepseek-ai/cordis';
import * as toolSkill from '@deepseek-ai/dsh-tool-skill';
import type {
  ToolActivationContext,
  ToolDefinition,
  ToolRegistrationOptions,
} from '@deepseek-ai/dsh-tools';
import type {} from '@sleepymug/dsh-arun/services';
import type {TafPlan} from '../taf/admission.ts';

export const name = 'taf-tool-skill';
export const inject: string[] = [...toolSkill.inject, 'arunRuns'];
export const Config: typeof toolSkill.Config = toolSkill.Config;

/**
 * Whether a step's session is a run's, or a member's of one, whose TAF has
 * skills.
 */
export function hasSkills(
  runs: Pick<Context['arunRuns'], 'runOf' | 'entry'>,
): (context: ToolActivationContext) => Promise<boolean> {
  return async ({agent}) => {
    const run = runs.runOf(agent.session.header.id);
    if (run === undefined) return false;
    const {harness} = await runs.entry(run);
    return (harness as TafPlan).skills.length > 0;
  };
}

export function apply(ctx: Context, config: toolSkill.Config): void {
  const {tools} = ctx;
  const when = hasSkills(ctx.arunRuns);
  // tool-skill registers through `ctx.tools` alone; its other calls are the
  // context's own.
  const shim: Context = Object.create(ctx, {
    tools: {
      value: Object.create(tools, {
        register: {
          value: (
            definition: ToolDefinition,
            options?: ToolRegistrationOptions,
          ) =>
            tools.register(
              definition,
              definition.name === 'skill' ? {...options, when} : options,
            ),
        },
      }),
    },
  });
  toolSkill.apply(shim, config);
}
