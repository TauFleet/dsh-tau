/**
 * The reaper: a task of its own that, as it starts and then every interval,
 * has the runs' service reap the sessions of the runs due (./service.ts,
 * `reap`), which it decides afresh each time from the registry, so that
 * nothing of it is lost as dsh restarts. A sweep that fails is logged, and
 * the next goes on.
 * @module @sleepymug/dsh-arun/backend/reaper
 */

import type {Platform} from '../platform.ts';
import {messageOf} from '../util/error.ts';

/** How often the reaper sweeps, by default. */
export const REAP_INTERVAL_MS = 60_000;

/** What the reaper is built on. */
export interface ReaperDeps {
  /** What reaps the sessions due at a time. */
  reap: (now: Date) => Promise<void>;
  platform: Platform;
  intervalMs?: number;
}

/** The reaper, sweeping from {@link start} until {@link stop}. */
export class Reaper {
  private cancel: (() => void) | undefined;
  private sweeping: Promise<void> | undefined;
  private stopped = false;

  constructor(private readonly deps: ReaperDeps) {}

  /** Sweep now, and then every interval. */
  start(): void {
    this.stopped = false;
    this.sweep();
  }

  /** Stop sweeping, and wait for a sweep under way. */
  async stop(): Promise<void> {
    this.stopped = true;
    this.cancel?.();
    this.cancel = undefined;
    await this.sweeping;
  }

  private sweep(): void {
    const {reap, platform} = this.deps;
    this.sweeping = reap(platform.now())
      .catch((error: unknown) => {
        platform.log(`the reaper's sweep failed: ${messageOf(error)}`);
      })
      .finally(() => {
        this.sweeping = undefined;
        if (this.stopped) return;
        this.cancel = platform.after(
          this.deps.intervalMs ?? REAP_INTERVAL_MS,
          () => {
            this.cancel = undefined;
            this.sweep();
          },
        );
      });
  }
}
