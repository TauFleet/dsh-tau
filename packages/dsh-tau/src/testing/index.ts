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
import type {Caller, Harness, HarnessBackend} from '../harness.ts';
import {type Platform, systemPlatform} from '../platform.ts';
import type {FleetPort} from '../runs/ports.ts';
import {Registry} from '../runs/registry.ts';
import {Runs} from '../runs/runs.ts';
import {FakeFleet} from './fleet.ts';
import {FakeSessions} from './sessions.ts';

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
  /** Serve a harness: its runs, as `caller` reaches them. */
  serve<H>(harness: Harness<H>): (caller: Caller) => HarnessBackend<H>;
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
  fleet = new FakeFleet(work),
  sessions = new FakeSessions(),
  platform = {...systemPlatform(), log: () => {}},
  archiveGraceMs,
}: TestBackendOptions): Promise<TestBackend> {
  const runs = new Runs({
    registry: new Registry(join(work, 'runs')),
    fleet,
    platform,
    boxesProject: join(work, 'boxes'),
  });
  await runs.load();
  const service = new RunService({
    runs,
    sessions,
    fleet,
    platform,
    ...(archiveGraceMs === undefined ? {} : {archiveGraceMs}),
  });
  await service.load();
  return {
    runs,
    service,
    fleet,
    sessions,
    serve(harness) {
      runs.attach(harness as Harness);
      return caller => backendFor(service, harness, caller);
    },
    definition(harness) {
      runs.attach(harness as Harness);
      return serviceOf(
        harness,
        caller => backendFor(service, harness, caller),
        box => runs.runOfBox(box),
      );
    },
    async close() {
      await service.close();
      await runs.close();
    },
  };
}
