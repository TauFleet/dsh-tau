/**
 * start-model, as a dsh plugin that a harness's agent preset mounts: a run's
 * session starts on the model its harness names (`startModel`), in place of
 * dsh's default, as every other session starts on dsh's default. dsh's agent
 * gives each step the model chosen for its session, from the model picked in
 * its chat box, then the model of its last request, which its log keeps, then
 * dsh's default; this plugin takes the default's place alone: as dsh creates
 * a session's agent, before its first request, with no model picked yet, it
 * chooses the harness's model for it, as a person picks one, so its log keeps
 * the choice, its system prompt names it, as the persona's `{{model}}`, and a
 * person switches a run's session's model as any other's.
 * @module @sleepymug/dsh-tau/preset/model
 */

import type {Context} from '@deepseek-ai/cordis';
import {modelSelectionProjectionDefinition} from '@deepseek-ai/dsh-agent';
import type {Agent} from '@deepseek-ai/dsh-agent';
import type {} from '@deepseek-ai/dsh-api-session-controller';
import {ReasoningEffortId} from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-session-projection';
import type {} from '../services.ts';
import type {StartModel} from '../harness.ts';
import type {RunBoxes} from '../runs/ports.ts';

export const name = 'start-model';
export const inject: string[] = ['tauRuns', 'sessionProjections'];

/** A model chosen for a session, as dsh's agent records it. */
export type ModelChoice = Parameters<Agent['model']['select']>[0];

/**
 * The model a session starts on, as `model` has it: its route, with its effort
 * or none, the route's own; or `current`, dsh's default, with its effort; or
 * none of its own, without either.
 */
export function choiceFor(
  current: ModelChoice | undefined,
  model: StartModel,
): ModelChoice | undefined {
  const {route, reasoningEffort} = model;
  const effort =
    reasoningEffort === undefined
      ? undefined
      : ReasoningEffortId(reasoningEffort);
  if (route !== undefined) {
    const choice = {provider: route.provider, model: route.model};
    if (effort === undefined) return choice;
    return {...choice, reasoningEffort: effort};
  }
  if (current === undefined || effort === undefined) return undefined;
  return {...current, reasoningEffort: effort};
}

export async function apply(ctx: Context): Promise<void> {
  // dsh's own fold of the model picked, as a unit of the preset's, whose
  // handle reads it: the registry's read by key is deprecated.
  const {wire: _wire, ...fold} = modelSelectionProjectionDefinition;
  const selection = await ctx.sessionProjections.register({
    ...fold,
    key: 'tauModelSelection',
  });
  const runs: RunBoxes = ctx.tauRuns;
  ctx.on('agent/created', ({agent}) => {
    // Where dsh would give its default: no request made yet, and no model
    // picked in the session.
    if (
      agent.session.requestHeader() !== undefined ||
      selection.stateOf(agent.session).pending !== null
    ) {
      return undefined;
    }
    const model = runs.harnessOf(agent.session.header.id)?.startModel?.() ?? {};
    const choice = choiceFor(agent.model.current(), model);
    if (choice !== undefined) agent.model.select(choice);
    return undefined;
  });
}
