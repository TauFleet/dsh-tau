/**
 * taf-model, the model every TAF's session starts on (./model.ts), as a dsh
 * plugin that provides it as `ctx.tafModel`, for the `taf` preset
 * (../preset/model.ts). Its config is the model's fields alone, so a
 * profile's patch, which replaces a row's whole config, or dsh's settings,
 * set them without restating anything else; each is volatile, so a change
 * reaches the next TAF's session to start, and nothing is mounted again. It
 * needs nothing.
 * @module @sleepymug/dsh-taf/taf/model-plugin
 */

import type {Context, Volatile} from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type {} from '../services.ts';
import {tafModel} from './model.ts';
import type {TafModel} from './model.ts';

export const name = 'taf-model';

export interface Config {
  /**
   * The provider of the model a TAF's session starts on, with `model`; unset
   * for dsh's default model.
   */
  provider: Volatile<string | undefined>;
  /**
   * The model a TAF's session starts on, the provider's id of it, with
   * `provider`.
   */
  model: Volatile<string | undefined>;
  /**
   * The reasoning effort a TAF's session starts with, as the provider names it;
   * unset for the model's own, or dsh's default's.
   */
  reasoningEffort: Volatile<string | undefined>;
}

export const Config: z<
  {provider?: string; model?: string; reasoningEffort?: string},
  Config
> = z.object({
  provider: z.string().volatile(),
  model: z.string().volatile(),
  reasoningEffort: z.string().volatile(),
});

export function apply(ctx: Context, config: Config): void {
  const current = (): TafModel =>
    tafModel({
      provider: config.provider.get(),
      model: config.model.get(),
      reasoningEffort: config.reasoningEffort.get(),
    });
  // A wrong model fails the plugin as it loads; one changed later, the first
  // request of each TAF's session that starts.
  current();
  ctx.provide('tafModel', {current});
}
