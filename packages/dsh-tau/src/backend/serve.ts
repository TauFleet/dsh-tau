/**
 * A harness's fleet service, as dsh-tau serves it through fleet's gateway: the
 * harness's own spec, and its routes, each call served by the harness's runs as
 * the caller the gateway says reaches them (./callers.ts); tau's `Agents` and
 * `Runs`, its schema and its routes, for a harness without routes of its own;
 * and its class of caps `run`, of its runs, beside the harness's own.
 * @module @sleepymug/dsh-tau/backend/serve
 */

import {
  Agents,
  descriptors,
  routes as tauRoutes,
  Runs,
} from '@sleepymug/tau/rpc';
import type {ServiceDefinition} from '@sleepymug/fleet';
import type {Caller, Harness, HarnessBackend} from '../harness.ts';
import {RUN_CAP} from '../runs/ports.ts';
import {callerFrom} from './callers.ts';

/**
 * The service of `harness`, each call served by `backendFor` its caller, a
 * box's as `runOfBox` says whose run it is, and whose.
 * @param id - which service by its name it is, its dsh home's
 *     (../service-id.ts), whose caps are its runs' and its harness's things'.
 */
export function serviceOf<H>(
  harness: Harness<H>,
  id: string,
  backendFor: (caller: Caller) => HarnessBackend<H>,
  runOfBox: (box: string) => {run: string; user: string} | undefined,
): ServiceDefinition {
  const {
    routes = tauRoutes,
    schema = descriptors(),
    services = [Agents, Runs],
    ...spec
  } = harness.service;
  return {
    ...spec,
    id,
    schema,
    services,
    caps: {
      ...spec.caps,
      [RUN_CAP]: {
        description:
          'A run, by its id: its status, its result and its trace, and releasing it.',
        parameterized: true,
      },
    },
    routes: routes(context => backendFor(callerFrom(context, runOfBox))),
  };
}
