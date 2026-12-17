/**
 * A harness's fleet service, as dsh-arun serves it through fleet's gateway: the
 * harness's own spec, and its routes, each call served by the harness's runs as
 * the caller the gateway says reaches them (./callers.ts); arun's `Agents` and
 * `Runs`, its schema and its routes, for a harness without routes of its own.
 * @module @sleepymug/dsh-arun/backend/serve
 */

import {
  Agents,
  descriptors,
  routes as arunRoutes,
  Runs,
} from '@sleepymug/arun/rpc';
import type {ServiceDefinition} from '@sleepymug/fleet';
import type {Caller, Harness, HarnessBackend} from '../harness.ts';
import {callerFrom} from './callers.ts';

/**
 * The service of `harness`, each call served by `backendFor` its caller, a
 * box's as `runOfBox` says whose run it is.
 */
export function serviceOf<H>(
  harness: Harness<H>,
  backendFor: (caller: Caller) => HarnessBackend<H>,
  runOfBox: (box: string) => string | undefined,
): ServiceDefinition {
  const {
    routes = arunRoutes,
    schema = descriptors(),
    services = [Agents, Runs],
    ...spec
  } = harness.service;
  return {
    ...spec,
    schema,
    services,
    routes: routes(context => backendFor(callerFrom(context, runOfBox))),
  };
}
