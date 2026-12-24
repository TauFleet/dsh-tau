/**
 * A harness's start model, the model each of its runs' sessions starts on
 * (`Harness.startModel`), as a row of the harness's bundle's configures it: a
 * dsh plugin whose config is the model's fields alone, `provider` and `model`
 * together, a route, and `reasoningEffort`, each unset to follow dsh's default
 * model, so a profile's patch, which replaces a row's whole config, or dsh's
 * settings, as the web UI's start model page saves them (./client/), set them
 * without restating anything else. Each field is volatile, so a change reaches
 * the next run's session to start, and nothing is mounted again. A harness's
 * row is a module of its own, which names the row, takes `StartModelConfig` as
 * its `Config`, and applies `provideStartModel`, as dsh-taf's `taf-model`
 * does, and provides the model on dsh's context, as the harness's own plugin
 * reads it.
 * @module @sleepymug/dsh-tau/start-model
 */

import type {Context, Volatile} from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type {StartModel} from './harness.ts';

/**
 * The model as a start model row's config has it now, which may change while
 * dsh runs; a harness reads it as a run's session starts.
 */
export interface StartModelChoice {
  current(): StartModel;
}

/** A start model row's config, its fields each volatile. */
export interface StartModelConfig {
  /**
   * The provider of the model a run's session starts on, with `model`; unset
   * for dsh's default model.
   */
  provider: Volatile<string | undefined>;
  /**
   * The model a run's session starts on, the provider's id of it, with
   * `provider`.
   */
  model: Volatile<string | undefined>;
  /**
   * The reasoning effort a run's session starts with, as the provider names
   * it; unset for the model's own, or dsh's default's.
   */
  reasoningEffort: Volatile<string | undefined>;
}

/** A start model row's config schema, its harness's row's `Config`. */
export const StartModelConfig: z<
  {provider?: string; model?: string; reasoningEffort?: string},
  StartModelConfig
> = z.object({
  provider: z.string().volatile(),
  model: z.string().volatile(),
  reasoningEffort: z.string().volatile(),
});

/**
 * The model the fields of the row `row`'s config name, an empty field as one
 * unset; a provider without its model, or a model without its provider,
 * fails, naming the row.
 */
export function startModelOf(
  row: string,
  fields: {
    provider?: string | undefined;
    model?: string | undefined;
    reasoningEffort?: string | undefined;
  },
): StartModel {
  const provider = fields.provider || undefined;
  const model = fields.model || undefined;
  const reasoningEffort = fields.reasoningEffort || undefined;
  if ((provider === undefined) !== (model === undefined)) {
    throw new Error(
      `${row}: provider and model are given together, or neither, for dsh's default model`,
    );
  }
  const start: {-readonly [K in keyof StartModel]: StartModel[K]} = {};
  if (provider !== undefined && model !== undefined) {
    start.route = {provider, model};
  }
  if (reasoningEffort !== undefined) start.reasoningEffort = reasoningEffort;
  return start;
}

/**
 * Provide the model the row `row`'s config names as `ctx[service]`, a
 * `StartModelChoice`, which the harness's plugin injects. A wrong model fails
 * the row as it loads; one changed later, the first request of each run's
 * session that starts.
 */
export function provideStartModel(
  ctx: Context,
  service: string,
  row: string,
  config: StartModelConfig,
): void {
  const current = (): StartModel =>
    startModelOf(row, {
      provider: config.provider.get(),
      model: config.model.get(),
      reasoningEffort: config.reasoningEffort.get(),
    });
  current();
  const choice: StartModelChoice = {current};
  ctx.provide(service, choice);
}
