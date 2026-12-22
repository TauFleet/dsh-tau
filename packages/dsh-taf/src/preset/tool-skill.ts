/**
 * taf-tool-skill, dsh's tool-skill as dsh-taf's `taf` agent preset mounts it:
 * the catalog of the TAF's skills, and the tool that loads one, offered only
 * to a session whose TAF has skills. tool-skill registers its `skill` for
 * every agent, so this plugin is tool-skill, whose `skill` it registers in a
 * registry of tools added for each agent, and adds it, as an agent is made, for
 * one whose session is a run's, or a member's of one, whose TAF has skills
 * (../taf/admission.ts).
 * @module @sleepymug/dsh-taf/preset/tool-skill
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-agent';
import * as toolSkill from '@deepseek-ai/dsh-tool-skill';
import type {ToolDefinition} from '@deepseek-ai/dsh-tools';
import {AgentToolRegistry} from '@deepseek-ai/dsh-tools/pipeline';
import type {} from '@sleepymug/dsh-tau/services';
import type {TafPlan} from '../taf/admission.ts';

export const name = 'taf-tool-skill';
export const inject: string[] = [...toolSkill.inject, 'tauRuns'];
export const Config: typeof toolSkill.Config = toolSkill.Config;

/** Whether a session is a run's, or a member's of one, whose TAF has skills. */
async function hasSkills(
  runs: Pick<Context['tauRuns'], 'runOf' | 'entry'>,
  sessionId: string,
): Promise<boolean> {
  const run = runs.runOf(sessionId);
  if (run === undefined) return false;
  const {harness} = await runs.entry(run);
  return (harness as TafPlan).skills.length > 0;
}

export function apply(ctx: Context, config: toolSkill.Config): void {
  const added = new AgentToolRegistry();
  // tool-skill registers through `ctx.tools` alone, its `skill`; its other
  // calls are the context's own.
  const shim: Context = Object.create(ctx, {
    tools: {
      value: Object.create(ctx.tools, {
        register: {
          value: (definition: ToolDefinition) => added.register(definition),
        },
      }),
    },
  });
  toolSkill.apply(shim, config);
  ctx.tools.include(added);
  // As the agent is made, which dsh waits for before its first step, and again
  // as its session is resumed: a run is known before its session is made, and
  // its TAF's skills are the same for as long as it lasts. `agent/pre-step`
  // would be too late, as dsh takes a step's tools before it.
  ctx.on('agent/created', async ({agent}) => {
    if (await hasSkills(ctx.tauRuns, agent.session.header.id)) {
      added.set(
        agent,
        added.getAll().map(({name}) => name),
      );
    }
    return undefined;
  });
}
