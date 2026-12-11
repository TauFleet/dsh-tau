/**
 * fleet's gateway, as the runs build on it ({@link FleetPort}), through
 * the fleet SDK: its boxes, each made with what a run's box needs, and asked of
 * as the fleet SDK's `FleetBox`, its state named as the runs name it.
 * @module @sleepymug/dsh-tau/tau/fleet
 */

import {BoxState as State, type Fleet, type FleetBox} from '@sleepymug/fleet';
import {ServiceKind} from '@sleepymug/fleet-protocol/gateway';
import type {BoxState, FleetBoxPort, FleetPort} from './ports.ts';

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
    create: async spec => (await client.create(spec)).id,
    list: async () =>
      (await client.list()).map(({id, labels}) => ({id, labels})),
    box: id => boxOf(client.box(id)),
    services: async () =>
      (await client.serviceList()).map(({name, kind}) => ({
        name,
        plain: kind === ServiceKind.PLAIN,
      })),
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
