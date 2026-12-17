/**
 * The services dsh-taf's plugins provide on dsh's context, as a plugin that
 * uses one declares it: `import type {} from '@sleepymug/dsh-taf/services'`.
 * - `ctx.tafModel`: the model a TAF's run's session starts on, as its config
 *   has it now (./taf/model-plugin.ts).
 * @module @sleepymug/dsh-taf/services
 */

import type {} from '@deepseek-ai/cordis';
import type {StartModelChoice} from '@sleepymug/dsh-tau/start-model';

declare module '@deepseek-ai/cordis' {
  interface Context {
    tafModel: StartModelChoice;
  }
}
