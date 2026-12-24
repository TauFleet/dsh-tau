/**
 * What serves harnesses, as `ctx.tauBackend` (./plugin.ts): each harness's
 * runs are run here, and its service (./serve.ts) registered with fleet's
 * gateway, until the harness, or this, is closed.
 * @module @sleepymug/dsh-tau/backend/serving
 */

import type {Registration, ServiceDefinition} from '@sleepymug/fleet';
import type {
  Caller,
  Harness,
  HarnessBackend,
  Served,
  TauBackend,
} from '../harness.ts';
import type {FleetPort, RunLifecycle} from '../runs/ports.ts';
import {backendFor, type Operations} from './backend.ts';
import {serviceOf} from './serve.ts';

/** What the harnesses are served on. */
export interface ServingDeps {
  /** Register a service with the gateway, which serves it until closed. */
  register: (definition: ServiceDefinition) => Promise<Registration>;
  runs: Pick<RunLifecycle, 'attach' | 'runOfBox' | 'serviceId'>;
  service: Operations;
  fleet: Pick<FleetPort, 'createCap' | 'destroyCap'>;
  log: (message: string) => void;
}

/** The harnesses served now, and what serves another. */
export class ServingBackend implements TauBackend {
  private readonly served = new Set<Served>();

  constructor(private readonly deps: ServingDeps) {}

  async serve<H>(harness: Harness<H>): Promise<Served<H>> {
    const {register, runs, service, fleet, log} = this.deps;
    const detach = runs.attach(harness as Harness);
    const forCaller = (caller: Caller): HarnessBackend<H> =>
      backendFor(service, fleet, harness, caller);
    let registration: Registration;
    try {
      registration = await register(
        serviceOf(harness, runs.serviceId, forCaller, box =>
          runs.runOfBox(box),
        ),
      );
    } catch (error) {
      detach();
      throw error;
    }
    const {spec} = registration;
    const one: Served<H> = {
      spec,
      backendFor: forCaller,
      close: () => {
        this.served.delete(one as Served);
        registration.close();
        detach();
      },
    };
    this.served.add(one as Served);
    log(`serving ${harness.service.name}`);
    return one;
  }

  /** Close every harness served. */
  close(): void {
    for (const harness of this.served) {
      harness.close();
    }
  }
}
