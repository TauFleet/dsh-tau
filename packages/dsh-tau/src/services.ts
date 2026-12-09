/**
 * The services dsh-tau's plugins provide on dsh's context, as a plugin that
 * uses one declares it: `import type {} from '@sleepymug/dsh-tau/services'`.
 * - `ctx.fleet`: the client of fleet's gateway (./tau/runs-plugin.ts), whose
 *   connection the runs' boxes, and the tau service, are held on.
 * - `ctx.tauRuns`: the runs of taus and their boxes
 *   (./tau/runs-plugin.ts), as the world uses them and as the tau backend does
 *   (./tau/ports.ts).
 * - `ctx.tauModel`: the model a tau's session starts on, as its config has
 *   it now (./tau/model-plugin.ts).
 * @module @sleepymug/dsh-tau/services
 */

import type {} from '@deepseek-ai/cordis';
import type {Fleet} from '@sleepymug/fleet';
import type {TauModelChoice} from './tau/model.ts';
import type {RunLifecycle, TauBoxes} from './tau/ports.ts';
import type {TauMembers} from './dsh/members.ts';
import type {MemberBoxes} from './tau/member-boxes.ts';

declare module '@deepseek-ai/cordis' {
  interface Context {
    fleet: Fleet;
    tauRuns: TauBoxes & RunLifecycle;
    /**
     * Shared environment view; never use it for root run lifecycle operations.
     */
    tauBoxes: MemberBoxes;
    /** Trusted native child membership and run admission state. */
    tauMembers: TauMembers;
    tauModel: TauModelChoice;
  }
}
