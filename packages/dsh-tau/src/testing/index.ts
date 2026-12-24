/**
 * `@sleepymug/dsh-tau/testing`: what a harness's tests, and dsh-tau's own,
 * stand in for dsh and fleet's gateway with: a fake gateway, whose boxes are
 * folders ({@link FakeFleet}); dsh's sessions as a record ({@link
 * FakeSessions}); a platform whose time the test moves ({@link
 * manualPlatform}); the runs and their service on them, which serve a
 * harness as the gateway would, without it ({@link testBackend}); and a
 * harness served there, its service's calls by caller, with what a test does
 * with a run as a caller does (./served.ts). A real gateway is
 * `@sleepymug/dsh-tau/testing/gateway`'s (./gateway.ts).
 * @module @sleepymug/dsh-tau/testing
 */

import {join} from 'node:path';
import type {ServiceDefinition} from '@sleepymug/fleet';
import {backendFor} from '../backend/backend.ts';
import {serviceOf} from '../backend/serve.ts';
import {RunService, type Sessions} from '../backend/service.ts';
import {
  type Caller,
  type CallerId,
  type Harness,
  type HarnessBackend,
  userOf,
} from '../harness.ts';
import {type Platform, systemPlatform} from '../platform.ts';
import {serviceId} from '../service-id.ts';
import type {FleetPort} from '../runs/ports.ts';
import {Registry} from '../runs/registry.ts';
import {Runs} from '../runs/runs.ts';
import {FakeFleet, KeptCaps, keeping} from './fleet.ts';
import {FakeSessions} from './sessions.ts';
import {HOST} from './served.ts';

export {FakeFleet, type Left} from './fleet.ts';
export {FakeSessions} from './sessions.ts';
export {fleetOf} from '../runs/fleet.ts';
export {type ManualPlatform, manualPlatform} from './platform.ts';
export {
  deliver,
  deliveries,
  entryOf,
  type Finishing,
  finish,
  HOST,
  listed,
  resultOf,
  type ServedHarness,
  servedHarness,
} from './served.ts';

/** What the runs of a test are built on; each has a default. */
export interface TestBackendOptions {
  /** A folder of the test's, where the registry and the boxes' files are. */
  work: string;
  /** The gateway; a {@link FakeFleet} whose boxes are in `work`. */
  fleet?: FleetPort;
  /** dsh's sessions; a {@link FakeSessions}. */
  sessions?: Sessions;
  /** The platform; the process's, which logs nothing. */
  platform?: Platform;
  /** The archive grace; the service's own by default. */
  archiveGraceMs?: number;
}

/** The runs, and their service, of a test. */
export interface TestBackend {
  readonly runs: Runs;
  readonly service: RunService;
  readonly fleet: FleetPort;
  readonly sessions: Sessions;
  /**
   * Serve a harness: its runs, as `caller` reaches them, holding what the
   * gateway holds for it ({@link TestBackend.callerOf}).
   */
  serve<H>(harness: Harness<H>): (caller: CallerId) => HarnessBackend<H>;
  /**
   * `caller`, as a call of `service`'s comes from it, holding, whenever it is
   * asked, the caps of the service's the gateway keeps for it, as the runs
   * made them ({@link TestBackend.capsOf}).
   */
  callerOf(caller: CallerId, service: string): Caller;
  /**
   * The caps of `service`'s `caller` holds, as the gateway tells the service,
   * each without its name.
   */
  capsOf(caller: CallerId, service: string): string[];
  /**
   * A harness's fleet service, as dsh-tau serves it, its calls served by these
   * runs, for a test's own gateway to serve.
   */
  definition<H>(harness: Harness<H>): ServiceDefinition;
  /** Stop watching the runs, and stop the boxes started. */
  close(): Promise<void>;
}

/**
 * The runs and their service, loaded, in `work`, on a fake gateway and fake
 * sessions unless the options give others.
 */
export async function testBackend({
  work,
  fleet: given = new FakeFleet(work),
  sessions = new FakeSessions(),
  platform = {...systemPlatform(), log: () => {}},
  archiveGraceMs,
}: TestBackendOptions): Promise<TestBackend> {
  const {fleet, kept} = withCaps(given);
  const runs = await runsIn(work, fleet, platform);
  const service = new RunService({
    runs,
    sessions,
    fleet,
    platform,
    archiveGraceMs,
  });
  await service.load();
  const callerOf = (caller: CallerId, name: string): Caller => ({
    ...caller,
    get caps() {
      return kept.of(caller, name);
    },
  });
  return {
    runs,
    service,
    fleet,
    sessions,
    callerOf,
    capsOf: (caller, name) => kept.of(caller, name),
    serve(harness) {
      runs.attach(harness as Harness);
      return caller =>
        backendFor(
          service,
          fleet,
          harness,
          callerOf(caller, harness.service.name),
        );
    },
    definition(harness) {
      runs.attach(harness as Harness);
      return serviceOf(
        harness,
        runs.serviceId,
        caller => backendFor(service, fleet, harness, caller),
        box => runs.runOfBox(box),
      );
    },
    async close() {
      await service.close();
      await runs.close();
    },
  };
}

/**
 * The gateway `given`, and the caps it keeps: a fake's own, or a real one's,
 * followed from now on.
 */
function withCaps(given: FleetPort): {fleet: FleetPort; kept: KeptCaps} {
  if (given instanceof FakeFleet) return {fleet: given, kept: given.kept};
  const kept = new KeptCaps(userOf(HOST));
  return {fleet: keeping(given, kept), kept};
}

/** The runs kept in `work`, loaded, their boxes `fleet`'s. */
async function runsIn(
  work: string,
  fleet: FleetPort,
  platform: Platform,
): Promise<Runs> {
  const runs = new Runs({
    registry: new Registry(join(work, 'runs')),
    fleet,
    platform,
    serviceId: await serviceId(join(work, 'service-id'), platform),
    boxesProject: join(work, 'boxes'),
  });
  await runs.load();
  return runs;
}
