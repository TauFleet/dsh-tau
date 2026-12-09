/**
 * Join asynchronous collaborators without confusing a waiting parent with a
 * finished task. Admission and output freezing remain the caller's
 * responsibility.
 * @module @sleepymug/dsh-tau/dsh/settle
 */

import {abortable} from '../util/abort.ts';

/** The observable work of a main agent and its managed collaborators. */
export interface CollaborativeWork {
  /** Wait for the main agent's currently admitted work. */
  idle(): Promise<void>;
  /**
   * Join progressing children and their notifications; false if none existed.
   */
  join(): Promise<boolean>;
  /** Main session log position, including newly accepted completion notices. */
  sequence(): number;
}

/**
 * Wait for an idle main agent, join child work, and recheck the main agent.
 * Child notifications can wake the parent and dispatch another round of work.
 * An unchanged idle observation with no joined children is the fixed point.
 */
export async function settleWork(
  work: CollaborativeWork,
  signal: AbortSignal,
): Promise<void> {
  for (;;) {
    signal.throwIfAborted();
    await abortable(work.idle(), signal);
    const sequence = work.sequence();
    const joined = await abortable(work.join(), signal);
    await abortable(work.idle(), signal);
    signal.throwIfAborted();
    if (!joined && sequence === work.sequence()) return;
  }
}
