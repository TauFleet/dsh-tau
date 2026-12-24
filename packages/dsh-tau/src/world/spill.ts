/**
 * `ctx.spillStore` of a host dsh-tau is installed in: dsh's own local
 * store, which this service mounts where only it sees it, with its config,
 * as dsh-base's `spill-local` row has it, for every session that is not a
 * run's. A run's session's is refused: a spill file would sit on the host,
 * where its model, whose files are its box's, cannot read it, so dsh keeps
 * the whole result in the conversation instead, as it does when a store
 * fails.
 * @module @sleepymug/dsh-tau/world/spill
 */

import type {Context} from '@deepseek-ai/cordis';
import {SpillStore} from '@deepseek-ai/dsh-spill';
import type {SaveTextSpill, SpillRef} from '@deepseek-ai/dsh-spill';
import {LocalSpillStore} from '@deepseek-ai/dsh-spill-local';
import type {Config} from '@deepseek-ai/dsh-spill-local';
import type {} from '../services.ts';
import type {RunBoxes} from '../runs/ports.ts';

export type {Config};

/** The host's `ctx.spillStore`, which refuses a run's session a spill. */
export class WorldSpillStore extends SpillStore {
  static inject: string[] = ['tauRuns'];

  /** Which sessions are a run's. */
  private readonly runs: Pick<RunBoxes, 'runOf'>;
  /** dsh's local store, for every session that is not a run's. */
  private readonly local: Promise<SpillStore>;

  constructor(ctx: Context, config: Config) {
    super(ctx);
    this.runs = ctx.tauRuns;
    // Mounted where only this service sees it, so that it does not stand in for
    // this one.
    const isolated = ctx.isolate('spillStore');
    this.local = (async () => {
      await isolated.plugin(LocalSpillStore, config ?? {});
      return isolated.get('spillStore') as SpillStore;
    })();
  }

  async saveText(input: SaveTextSpill): Promise<SpillRef> {
    const session = input.owner.sessionId;
    if (this.runs.runOf(session) !== undefined) {
      throw new Error(
        `${session} is a run's session, whose files are its box's, so it has no spill files`,
      );
    }
    const local = await this.local;
    return local.saveText(input);
  }
}

// cordis's loader takes a class plugin as its module's default export.
// eslint-disable-next-line no-restricted-syntax
export default WorldSpillStore;
