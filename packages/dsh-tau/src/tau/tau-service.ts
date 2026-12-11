/**
 * The tau service, which the tau backend serves through fleet's gateway
 * (./plugin.ts): `tau.v1.Runs`, its schema tau's own, with its comments;
 * its package, tau itself, which is its client, so every box has
 * `@sleepymug/tau` to import and the `tau` command on its PATH, both told by
 * the service's environment to run taus through tau's fleet adaptor, to this
 * service; and
 * its calls, each served for who the gateway says makes it: from a box, the
 * session whose box it is, which reaches only the runs it started; from a
 * client of the gateway, such as the host's `tau` command, the host, which
 * reaches every run.
 * @module @sleepymug/dsh-tau/tau/tau-service
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {callerOf, type ServiceDefinition} from '@sleepymug/fleet';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {
  descriptors,
  Runs,
  type RunBackend,
  runsRoutes,
} from '@sleepymug/tau/rpc';
import {HOST, type Caller} from './registry.ts';

/** The service's name, and so its path through the gateway, `/services/tau`. */
export const SERVICE = 'tau';

/**
 * What the tau service says it is, for whoever lists the services, on the host
 * too, and the box's README.
 */
export const DESCRIPTION =
  "Runs TAUs, each in a box of its own, as this box's run, which waits for each.";

/** What the tau service's command does, for the box's README. */
export const COMMANDS: Record<string, string> = {
  tau:
    'Runs a TAU and waits for it, `tau run <dir> name=value name:=json …`, a pair for each file and arg, as `tau usage <dir>` ' +
    'shows them, printing its result as JSON; or starts it, `tau start`, so that several run at once, for `tau finish <id> name=path …`, ' +
    'given where the outputs go; `tau exec <script>` runs a ' +
    'script on its SDK, wherever it is; `tau --help` says the rest.',
};

/**
 * How a box's programs use the tau service's package, its client, for the box's
 * README; and where, in the box, the package's TAU.md says what the client and
 * the command take and give, which the tau's semantics are, not dsh-tau's.
 */
export const CLIENT: string =
  '`defaultClient()`, from `@sleepymug/tau`, runs TAUs here, as the `tau` command does, in a script written for the task ' +
  'at hand that `tau exec <script>` runs, wherever it is: ' +
  '`const tau = await defaultClient(); await tau.run(dir, call)` runs one and waits, ' +
  'giving its result, `{ result, ok, text, failure }`; `start` gives a run, whose `finish` and `release` let several run at once. ' +
  `What a call is, and what a run promises: ${BOX_LAYOUT.services}/${SERVICE}/TAU.md.`;

/**
 * The tau service's package, which the gateway puts in every box: tau, as
 * installed beside this package.
 */
export const TAU_PACKAGE: string = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/tau/package.json'),
);

/**
 * What the tau command in a box runs taus through: tau's fleet adaptor, which
 * fleet's transport takes to this service, through the box's services socket.
 */
export const SERVICE_ENV: Record<string, string> = {TAU_ADAPTOR: 'fleet'};

/**
 * The tau service, each call served by `backendFor` the caller: the host
 * for a client of the gateway, the session whose box `sessionOfBox` says a
 * box is for a call from it; a call from a box that is no run's is refused.
 */
export function tauService(
  sessionOfBox: (box: string) => string | undefined,
  backendFor: (caller: Caller) => RunBackend,
): ServiceDefinition {
  return {
    name: SERVICE,
    description: DESCRIPTION,
    schema: descriptors(),
    services: [Runs],
    package: TAU_PACKAGE,
    env: SERVICE_ENV,
    commands: COMMANDS,
    client: CLIENT,
    routes: runsRoutes(context => {
      const {from} = callerOf(context);
      if (from.case !== 'box') return backendFor(HOST);
      const sessionId = sessionOfBox(from.value.id);
      if (sessionId === undefined) {
        throw new ConnectError(
          "dsh-tau: this box is no tau run's, so it runs no taus",
          Code.PermissionDenied,
        );
      }
      return backendFor({kind: 'session', sessionId});
    }),
  };
}
