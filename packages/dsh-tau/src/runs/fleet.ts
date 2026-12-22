/**
 * fleet's gateway, as the runs build on it ({@link FleetPort}), through
 * the fleet SDK: its boxes, each made with what a run's box needs, and asked of
 * as the fleet SDK's `FleetBox`, its state named as the runs name it; and the
 * caps of the runs of this dsh's services, created and destroyed.
 * @module @sleepymug/dsh-tau/runs/fleet
 */

import {BoxState as State, type Fleet, type FleetBox} from '@sleepymug/fleet';
import type {BoxState, CapHolder, FleetBoxPort, FleetPort} from './ports.ts';

const STATES: Readonly<Record<number, BoxState>> = {
  [State.STOPPED]: 'stopped',
  [State.STARTING]: 'starting',
  [State.STARTED]: 'started',
  [State.STOPPING]: 'stopping',
  [State.GONE]: 'gone',
};

/** The runs' {@link FleetPort}, over the fleet SDK's client of the gateway. */
export function fleetOf(client: Fleet): FleetPort {
  return {
    create: async ({grant, maker, image, labels, env}) =>
      (
        await client.create({
          labels,
          env,
          grant,
          ...(maker === undefined ? {} : {maker}),
          ...(image === undefined ? {} : {image}),
        })
      ).id,
    list: async () =>
      (await client.list()).map(({id, labels}) => ({id, labels})),
    box: id => boxOf(client.box(id)),
    createCap: async (cap, holder) => {
      await client.caps.create({cap, holder: holderMessage(holder)});
    },
    destroyCap: async cap => {
      await client.caps.destroy({cap});
    },
  };
}

function boxOf(box: FleetBox): FleetBoxPort {
  return {
    id: box.id,
    api: box.api,
    watch: listener =>
      box.watch(state =>
        listener(
          state === 'removed' ? 'removed' : (STATES[state] ?? 'stopped'),
        ),
      ),
    start: () => box.start(),
    stop: () => box.stop(),
    remove: () => box.remove(),
    put: (archive, to) => box.put(archive, to),
    get: from => box.get(from),
  };
}

/** A holder, as the gateway's `Caps` names it. */
function holderMessage(holder: CapHolder): {
  of: {case: 'user'; value: string} | {case: 'box'; value: string};
} {
  return 'box' in holder
    ? {of: {case: 'box', value: holder.box}}
    : {of: {case: 'user', value: holder.user}};
}
