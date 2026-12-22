/**
 * What a failed call of fleet's gateway says of the gateway.
 * @module @sleepymug/dsh-tau/util/unreachable
 */

import {isLost} from '@sleepymug/tau/rpc';
import type {Platform} from '../platform.ts';
import {abortable} from './abort.ts';

/**
 * The first pause between asking fleet's gateway again while it cannot be
 * reached, which doubles each time, up to {@link MOST_PAUSE_MS}.
 */
const FIRST_PAUSE_MS = 100;
const MOST_PAUSE_MS = 2_000;

/**
 * Whether `error`, or what caused it, is a call that did not reach fleet's
 * gateway, or whose connection was lost before it answered: it says nothing of
 * what was asked, which may be asked again once the gateway is back.
 */
export function unreachable(error: unknown): boolean {
  for (let at = error; at instanceof Error; at = at.cause) {
    if (isLost(at)) return true;
  }
  return false;
}

/**
 * What `ask` gives, asked again, pausing between, longer each time, while
 * fleet's gateway cannot be reached; any other failure is `ask`'s.
 * @param signal - gives up the wait, which throws its reason.
 * @param waiting - told why, once, as the wait begins.
 */
export async function onceReached<T>(
  ask: () => Promise<T>,
  {
    platform,
    signal,
    waiting,
  }: {
    platform: Pick<Platform, 'after'>;
    signal: AbortSignal;
    waiting: (error: unknown) => void;
  },
): Promise<T> {
  for (
    let pause = FIRST_PAUSE_MS;
    ;
    pause = Math.min(pause * 2, MOST_PAUSE_MS)
  ) {
    try {
      return await ask();
    } catch (error) {
      if (signal.aborted || !unreachable(error)) throw error;
      if (pause === FIRST_PAUSE_MS) waiting(error);
    }
    await abortable(
      new Promise<void>(resolve => {
        platform.after(pause, resolve);
      }),
      signal,
    );
  }
}
