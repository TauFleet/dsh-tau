/**
 * taf-model, the model every TAF's run's session starts on, as dsh-tau's start
 * model row (@sleepymug/dsh-tau/start-model): a dsh plugin, its config the
 * model's fields alone, each volatile, which provides the model as
 * `ctx.tafModel`, for the runner (./plugin.ts). It needs nothing.
 * @module @sleepymug/dsh-taf/taf/model-plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import {provideStartModel} from '@sleepymug/dsh-tau/start-model';
import type {StartModelConfig} from '@sleepymug/dsh-tau/start-model';
import type {} from '../services.ts';

export {StartModelConfig as Config} from '@sleepymug/dsh-tau/start-model';

export const name = 'taf-model';

export function apply(ctx: Context, config: StartModelConfig): void {
  provideStartModel(ctx, 'tafModel', name, config);
}
