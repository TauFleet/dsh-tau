/**
 * The TAU runner (./service.ts) as fleet's gateway reaches it, tau's
 * `TauBackend` (https://github.com/TauFleet/tau/blob/main/docs/spec/rpc.md),
 * for a caller, whom each way in names, never the request: the service, whose
 * calls the gateway carries on from a box, for that box's run's session, or
 * from a client of the gateway, such as the host's `tau` command, for the host
 * (./tau-service.ts). It runs the TAUs it is brought, and keeps none of its
 * own: it has no agents, and registers none. Its failures are Connect's: a run
 * the caller does not reach is not found, a result asked of a run that has none
 * yet a failed precondition, and a call that does not fit its TAU, or breaks
 * the spec, an invalid argument.
 * @module @sleepymug/dsh-tau/tau/backend
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {Outcome, Status} from '@sleepymug/arun';
import type {TauBackend} from '@sleepymug/tau/rpc';
import type {Caller} from './registry.ts';
import type {TauService} from './service.ts';

/** What the backend asks of the service. */
export type Operations = Pick<
  TauService,
  'submit' | 'status' | 'result' | 'trace' | 'release' | 'list'
>;

/** The service's runs, as `caller` reaches them. */
export function backendFor(service: Operations, caller: Caller): TauBackend {
  return {
    agents: async () => [],
    describe: async name => {
      throw noAgent(name);
    },
    submit: async (_call, {agent}) => {
      throw noAgent(agent);
    },
    submitTau: async (tau, call, {agent, project}) =>
      (
        await service.submit(
          caller,
          project === undefined ? {agent} : {agent, project},
          tau,
          call,
        )
      ).sessionId,
    status: id => service.status(caller, id),
    result: id => service.result(caller, id),
    trace: (id, signal) => service.trace(caller, id, signal),
    release: id => service.release(caller, id),
    runs: async () =>
      (await service.list(caller)).map(run => ({
        id: run.sessionId,
        agent: run.agent,
        status: statusOf(run.result),
      })),
    register: async () => {
      throw keepsNone();
    },
    unregister: async () => {
      throw keepsNone();
    },
  };
}

/** A run the caller does not reach, as if it were not there. */
export function noRun(sessionId: string): ConnectError {
  return new ConnectError(
    `dsh-tau: no tau session ${sessionId}`,
    Code.NotFound,
  );
}

/**
 * Where a run is, as arun's status has it, from how it ended, if it did: it
 * has one result, numbered 1.
 */
export function statusOf(result: Outcome | undefined): Status {
  if (result === undefined) return {state: 'running'};
  const {ok, failure} = result;
  return failure === undefined
    ? {state: 'ended', result: 1, ok}
    : {state: 'ended', result: 1, ok, failure};
}

/** An agent asked of by name, which the runner has none of. */
function noAgent(name: string): ConnectError {
  return new ConnectError(
    `dsh-tau: no agent ${name}: dsh-tau runs the TAUs it is brought, and keeps none`,
    Code.NotFound,
  );
}

/** A TAU to keep, or drop, which the runner does not. */
function keepsNone(): ConnectError {
  return new ConnectError(
    "dsh-tau: dsh-tau keeps no TAUs: fleet's gateway does",
    Code.Unimplemented,
  );
}
