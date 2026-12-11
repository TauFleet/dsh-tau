/**
 * dsh-tau's service, which the TAU runner serves through fleet's gateway
 * (./plugin.ts), registered as a TAU runner: arun's `Agents` and `Runs`, and
 * tau's `Taus`, their schemas arun's and tau's own, with their comments, which
 * the gateway's service `tau` carries each run of a TAU to, and each call on
 * it; each call served for who the gateway says makes it: from a box, the
 * session whose box it is, which reaches only the runs it started; from a
 * client of the gateway, such as the host's `tau` command, the host, which
 * reaches every run.
 * @module @sleepymug/dsh-tau/tau/tau-service
 */

import {create} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError} from '@connectrpc/connect';
import {callerOf, type ServiceDefinition} from '@sleepymug/fleet';
import {
  Agents,
  descriptors as arunDescriptors,
  Runs,
} from '@sleepymug/arun/rpc';
import {
  descriptors as tauDescriptors,
  routes,
  type TauBackend,
  Taus,
} from '@sleepymug/tau/rpc';
import {HOST, type Caller} from './registry.ts';

/**
 * The service's name, and so its runs' ids through the gateway,
 * `dsh-tau/<session>`.
 */
export const SERVICE = 'dsh-tau';

/** What the service says it is, for whoever lists the services. */
export const DESCRIPTION =
  "Runs TAUs, each a dsh session in a box of its own, for the gateway's service tau.";

/**
 * The service, each call served by `backendFor` the caller: the host for a
 * client of the gateway, the session whose box `sessionOfBox` says a box is
 * for a call from it; a call from a box that is no run's is refused.
 */
export function tauService(
  sessionOfBox: (box: string) => string | undefined,
  backendFor: (caller: Caller) => TauBackend,
): ServiceDefinition {
  // Each file once, by its name, of what both have.
  const files = new Map(
    [...arunDescriptors().file, ...tauDescriptors().file].map(file => [
      file.name,
      file,
    ]),
  );
  return {
    name: SERVICE,
    description: DESCRIPTION,
    kind: 'tau-runner',
    schema: create(FileDescriptorSetSchema, {file: [...files.values()]}),
    services: [Agents, Runs, Taus],
    routes: routes(context => {
      const {from} = callerOf(context);
      if (from.case !== 'box') return backendFor(HOST);
      const sessionId = sessionOfBox(from.value.id);
      if (sessionId === undefined) {
        throw new ConnectError(
          "dsh-tau: this box is no TAU run's, so it runs no TAUs",
          Code.PermissionDenied,
        );
      }
      return backendFor({kind: 'session', sessionId});
    }),
  };
}
