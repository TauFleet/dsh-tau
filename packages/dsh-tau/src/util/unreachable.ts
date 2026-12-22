/**
 * What a failed call of fleet's gateway says of the gateway.
 * @module @sleepymug/dsh-tau/util/unreachable
 */

import {isLost} from '@sleepymug/tau/rpc';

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
