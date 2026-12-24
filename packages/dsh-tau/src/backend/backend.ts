/**
 * A harness's runs (./service.ts), as one caller reaches them: tau's
 * `Backend` (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md),
 * which the harness's routes serve, its agents the harness's, and a start of
 * the harness's own, for its own RPCs. The caller is whom each way in names,
 * never the request. Its failures are Connect's: a run the caller does not
 * reach is not found, and a result asked of a run that has none yet a failed
 * precondition.
 * @module @sleepymug/dsh-tau/backend/backend
 */

import type {
  Admit,
  Caller,
  CallerCaps,
  Harness,
  HarnessBackend,
} from '../harness.ts';
import {type FleetPort, holderOf} from '../runs/ports.ts';
import type {RunService} from './service.ts';
import {statusOf} from './service.ts';

/** What the backend asks of the service. */
export type Operations = Pick<
  RunService,
  'submit' | 'status' | 'result' | 'trace' | 'release' | 'list'
>;

/**
 * `harness`'s runs, as `caller` reaches them, and the caps of the harness's
 * service it holds, and makes through `fleet`.
 */
export function backendFor<H>(
  service: Operations,
  fleet: Pick<FleetPort, 'createCap' | 'destroyCap'>,
  harness: Harness<H>,
  caller: Caller,
): HarnessBackend<H> {
  const {name} = harness.service;
  const caps: CallerCaps = {
    holds: cap => caller.caps.includes(cap),
    create: cap => fleet.createCap(`${name}:${cap}`, holderOf(caller)),
    destroy: cap => fleet.destroyCap(`${name}:${cap}`),
  };
  const start: HarnessBackend<H>['start'] = async (begun, admit, signal) => {
    const {sessionId} = await service.submit(
      harness as Harness,
      caller,
      begun,
      admit as Admit<unknown>,
      signal,
    );
    return sessionId;
  };
  return {
    caller,
    caps,
    agents: async signal => ({agents: await harness.agents(caller, signal)}),
    describe: (agent, signal) => harness.describe(agent, caller, signal),
    submit: (call, begun, signal) =>
      start(
        begun,
        (folder, admitting) =>
          harness.admit(call, begun, folder, admitting, caller),
        signal,
      ),
    start,
    status: id => service.status(caller, id),
    result: id => service.result(caller, id),
    trace: (id, signal) => service.trace(caller, id, signal),
    release: id => service.release(caller, id),
    runs: async () => {
      const listed = await service.list(caller);
      const runs = listed.map(({sessionId, agent, result}) => ({
        id: sessionId,
        agent,
        status: statusOf(result),
      }));
      return {runs};
    },
  };
}
