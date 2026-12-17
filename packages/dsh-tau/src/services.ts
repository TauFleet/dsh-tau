/**
 * The services dsh-arun's plugins provide on dsh's context, as a plugin that
 * uses one declares it: `import type {} from '@sleepymug/dsh-arun/services'`.
 * - `ctx.fleet`: the client of fleet's gateway (./runs/plugin.ts), whose
 *   connection the runs' boxes, and the harnesses' services, are held on.
 * - `ctx.arunRuns`: the runs and their boxes (./runs/plugin.ts), as the box
 *   world and the presets' plugins use them, and as the backend does
 *   (./runs/ports.ts).
 * - `ctx.arunBackend`: what serves harnesses (./backend/plugin.ts).
 * @module @sleepymug/dsh-arun/services
 */

import type {} from '@deepseek-ai/cordis';
import type {Fleet} from '@sleepymug/fleet';
import type {ArunBackend} from './harness.ts';
import type {RunBoxes, RunLifecycle} from './runs/ports.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    fleet: Fleet;
    arunRuns: RunBoxes & RunLifecycle;
    arunBackend: ArunBackend;
  }
}
