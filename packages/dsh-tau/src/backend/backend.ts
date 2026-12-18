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

import type {Caller, Harness, HarnessBackend} from '../harness.ts';
import type {RunService} from './service.ts';
import {statusOf} from './service.ts';

/** What the backend asks of the service. */
export type Operations = Pick<
  RunService,
  'submit' | 'status' | 'result' | 'trace' | 'release' | 'list'
>;

/** `harness`'s runs, as `caller` reaches them. */
export function backendFor<H>(
  service: Operations,
  harness: Harness<H>,
  caller: Caller,
): HarnessBackend<H> {
  const {name} = harness.service;
  const start: HarnessBackend<H>['start'] = async (begun, admit, signal) =>
    (
      await service.submit(
        harness as Harness,
        caller,
        begun,
        admit as Parameters<Operations['submit']>[3],
        signal,
      )
    ).sessionId;
  return {
    caller,
    agents: signal => harness.agents(caller, signal),
    describe: (agent, signal) => harness.describe(agent, caller, signal),
    submit: (call, begun, signal) =>
      start(
        begun,
        (folder, admitting) =>
          harness.admit(call, begun, folder, admitting, caller),
        signal,
      ),
    start,
    status: id => service.status(name, caller, id),
    result: id => service.result(name, caller, id),
    trace: (id, signal) => service.trace(name, caller, id, signal),
    release: id => service.release(name, caller, id),
    runs: async () =>
      (await service.list(name, caller)).map(run => ({
        id: run.sessionId,
        agent: run.agent,
        status: statusOf(run.result),
      })),
  };
}
