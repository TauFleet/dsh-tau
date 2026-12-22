/**
 * tau-backend, the runs' service (./service.ts), as a dsh plugin that
 * provides what serves harnesses as `ctx.tauBackend`: it puts the service
 * together from the runs and their boxes, `ctx.tauRuns` (../runs/plugin.ts),
 * and dsh's sessions (../dsh/sessions.ts), each made with its harness's agent
 * preset; serves each harness's service through fleet's gateway
 * (./serve.ts), from as long as the harness is served until it is closed, or
 * this plugin unloads; has it follow which sessions dsh archives, whose runs
 * have no box (../dsh/archive.ts), each session a run's session starts, as
 * a subagent, join its run (../dsh/members.ts), and the agent of a run's
 * session, or of a member, occupy its box while it runs (../dsh/turns.ts);
 * and runs the reaper (./reaper.ts), which
 * archives the session of a run that ended once its archive grace has passed.
 * Its config is the archive grace.
 * @module @sleepymug/dsh-tau/backend/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import {followArchived} from '../dsh/archive.ts';
import {followMembers} from '../dsh/members.ts';
import {dshSessions} from '../dsh/sessions.ts';
import {followTurns} from '../dsh/turns.ts';
import type {
  TauBackend,
  Caller,
  Harness,
  HarnessBackend,
  Served,
} from '../harness.ts';
import {systemPlatform} from '../platform.ts';
import {fleetOf} from '../runs/fleet.ts';
import type {} from '../services.ts';
import {messageOf} from '../util/error.ts';
import {backendFor} from './backend.ts';
import {Reaper} from './reaper.ts';
import {serviceOf} from './serve.ts';
import {RunService} from './service.ts';

export const name = 'tau-backend';
export const inject: string[] = [
  'tauRuns',
  'fleet',
  'sessionController',
  'workspaceRegistry',
  'agents',
];

export interface Config {
  /**
   * How long an ended run's session stays unarchived, from the run's end or
   * the last use of its box, whichever is later, before the reaper archives
   * it, in milliseconds; 20 minutes by default.
   */
  archiveGraceMs?: number;
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const archiveGraceMs = config?.archiveGraceMs;
  if (
    archiveGraceMs !== undefined &&
    (typeof archiveGraceMs !== 'number' ||
      !Number.isFinite(archiveGraceMs) ||
      archiveGraceMs < 0)
  ) {
    throw new Error(
      `${name}: archiveGraceMs, if given, is a number of milliseconds, 0 or more`,
    );
  }
  const platform = systemPlatform();
  const runs = ctx.tauRuns;
  const fleet = fleetOf(ctx.fleet);
  const service = new RunService({
    runs,
    sessions: dshSessions(ctx, {log: platform.log}),
    fleet,
    platform,
    ...(archiveGraceMs === undefined ? {} : {archiveGraceMs}),
  });
  const reaper = new Reaper({reap: now => service.reap(now), platform});
  const served = new Set<Served>();
  const close = async (): Promise<void> => {
    for (const harness of served) {
      harness.close();
    }
    await reaper.stop();
    await service.close();
  };
  try {
    await service.load();
    ctx.effect(() => close, 'tau-backend runs');
    followArchived(ctx, archived => {
      service.followArchive(archived).catch((error: unknown) => {
        platform.log(
          `could not follow the archived sessions: ${messageOf(error)}`,
        );
      });
    });
    followMembers(ctx, runs);
    followTurns(ctx, runs);
    reaper.start();
  } catch (error) {
    // Unloaded while it started, so nothing else would close the service.
    await close();
    throw error;
  }
  const backend: TauBackend = {
    async serve<H>(harness: Harness<H>): Promise<Served<H>> {
      const detach = runs.attach(harness as Harness);
      const forCaller = (caller: Caller): HarnessBackend<H> =>
        backendFor(service, fleet, harness, caller);
      let registration;
      try {
        registration = await ctx.fleet.serve(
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
          served.delete(one as Served);
          registration.close();
          detach();
        },
      };
      served.add(one as Served);
      platform.log(`serving ${harness.service.name}`);
      return one;
    },
  };
  ctx.provide('tauBackend', backend);
}
