/**
 * Delivery sealing and scoped cancellation, separate from natural settlement.
 */
import {messageOf} from '../util/error.ts';

/** Host operations restricted to one root and its durable members. */
export interface CleanupWork {
  revoke(): Promise<void>;
  drain(): Promise<void>;
  idle(): Promise<void>;
  /**
   * Cancel and await only this run's live owned jobs; true if any were found.
   */
  jobs(): Promise<boolean>;
}

/**
 * Revoke before draining. Always attempt remaining cleanup after a failure.
 * Job waits are cancellation cleanup, never natural completion/notification
 * joins.
 */
export async function cleanupWork(
  work: CleanupWork,
  failOnLiveJobs: boolean,
): Promise<void> {
  const failures: string[] = [];
  let liveJobs = false;
  const attempt = async (operation: () => Promise<void>): Promise<void> => {
    try {
      await operation();
    } catch (error) {
      failures.push(messageOf(error));
    }
  };
  await attempt(() => work.revoke());
  await attempt(async () => {
    liveJobs = (await work.jobs()) || liveJobs;
  });
  await attempt(() => work.drain());
  await attempt(() => work.idle());
  // Catch jobs registered by an already admitted tool during the first sweep.
  await attempt(async () => {
    liveJobs = (await work.jobs()) || liveJobs;
  });
  if (liveJobs && failOnLiveJobs) {
    failures.push(
      'live background jobs at delivery were cancelled; task did not collect all work',
    );
  }
  if (failures.length > 0) {
    throw new Error(`tau cleanup failed: ${failures.join('; ')}`);
  }
}
