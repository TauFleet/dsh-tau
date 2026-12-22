/**
 * Who calls a harness's service, as fleet's gateway says it in each call's
 * `fleet-caller-bin` (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/services/index.md),
 * whether the call came to the service itself or through the gateway's
 * `tau`, never as the request says ({@link callerFrom}); and the boxes that
 * are no run's here whose runs are released once the gateway removes them
 * ({@link CallerBoxes}).
 * @module @sleepymug/dsh-tau/backend/callers
 */

import {Code, ConnectError, type HandlerContext} from '@connectrpc/connect';
import {callerOf} from '@sleepymug/fleet';
import type {Caller} from '../harness.ts';
import type {FleetPort} from '../runs/ports.ts';
import {messageOf} from '../util/error.ts';

/**
 * Who makes the call `context` is of: a client of the gateway, as its user;
 * the run whose box a box is, for a box that is a run's here, or was made
 * under one, its lineage as the gateway says it, so that what it started
 * outlives its box set up again, and is the run's; or any other box.
 * @param runOfBox - the run whose box a box is, and its user, if any.
 */
export function callerFrom(
  context: HandlerContext,
  runOfBox: (box: string) => {run: string; user: string} | undefined,
): Caller {
  const {from, caps} = callerOf(context);
  switch (from.case) {
    case 'client':
      return {kind: 'client', user: from.value.user, caps};
    case 'box': {
      // A box a run's box made, or one made under it, calls as the run.
      for (const box of [from.value.id, ...from.value.parents]) {
        const run = runOfBox(box);
        if (run !== undefined) {
          return {kind: 'run', ...run, box: from.value.id, caps};
        }
      }
      return {kind: 'box', box: from.value.id, owner: from.value.owner, caps};
    }
    default:
      throw new ConnectError(
        'dsh-tau: the gateway says no caller of the call',
        Code.PermissionDenied,
      );
  }
}

/** What the boxes followed are built on. */
export interface CallerBoxesDeps {
  fleet: Pick<FleetPort, 'box'>;
  /** Told, once, that a box followed is removed, or its container gone. */
  gone: (box: string) => Promise<void>;
  log: (message: string) => void;
}

/**
 * The boxes that are no run's here which started runs here, each followed
 * through the gateway's watch of it, which this dsh's user may use, holding
 * every box of its user's, until it is removed, or its container is gone, so
 * that the runs it started are released: nothing of it can take their
 * results after. Another user's box, of a public harness's caller, cannot be
 * followed so, nor its runs' boxes made for it: that waits for a harness
 * that serves other users.
 */
export class CallerBoxes {
  /** What stops following each box, by its id. */
  private readonly followed = new Map<string, () => void>();

  constructor(private readonly deps: CallerBoxesDeps) {}

  /** Follow a box, unless it is followed already. */
  follow(box: string): void {
    if (this.followed.has(box)) return;
    let gone = false;
    let stop: (() => void) | undefined;
    this.followed.set(box, () => {
      stop?.();
    });
    stop = this.deps.fleet.box(box).watch(state => {
      if (gone || (state !== 'removed' && state !== 'gone')) return;
      gone = true;
      // Told as the watch begins, maybe before it gave what stops it.
      queueMicrotask(() => {
        this.unfollow(box);
        this.deps.gone(box).catch((error: unknown) => {
          this.deps.log(
            `could not release the runs of the box ${box}, which is gone: ${messageOf(error)}`,
          );
        });
      });
    });
  }

  /** Stop following a box. */
  unfollow(box: string): void {
    this.followed.get(box)?.();
    this.followed.delete(box);
  }

  /** Stop following every box. */
  close(): void {
    for (const stop of this.followed.values()) {
      stop();
    }
    this.followed.clear();
  }
}
