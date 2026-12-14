/**
 * The services dsh-tau's plugins provide on dsh's context, as a plugin that
 * uses one declares it: `import type {} from '@sleepymug/dsh-tau/services'`.
 * - `ctx.tauModel`: the model a TAU's run's session starts on, as its config
 *   has it now (./tau/model-plugin.ts).
 * @module @sleepymug/dsh-tau/services
 */

import type {} from '@deepseek-ai/cordis';
import type {TauModelChoice} from './tau/model.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    tauModel: TauModelChoice;
  }
}
