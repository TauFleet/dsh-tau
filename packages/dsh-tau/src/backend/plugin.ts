/**
 * tau-backend, the runs' service (./service.ts), as a dsh plugin that
 * provides what serves harnesses as `ctx.tauBackend`: it puts the service
 * together from the runs and their boxes, `ctx.tauRuns` (../runs/plugin.ts),
 * and dsh's sessions (../dsh/sessions.ts), each made with its harness's agent
 * preset; serves each harness's service through fleet's gateway
 * (./serving.ts), from as long as the harness is served until it is closed, or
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
import {systemPlatform} from '../platform.ts';
import {fleetOf} from '../runs/fleet.ts';
import type {} from '../services.ts';
import {messageOf} from '../util/error.ts';
import {Reaper} from './reaper.ts';
import {RunService} from './service.ts';
import {ServingBackend} from './serving.ts';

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

/** The archive grace the config gives, checked; undefined for none. */
function graceOf(config: Config): number | undefined {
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
  return archiveGraceMs;
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const archiveGraceMs = graceOf(config);
  const platform = systemPlatform();
  const {log} = platform;
  const runs = ctx.tauRuns;
  const fleet = fleetOf(ctx.fleet);
  const service = new RunService({
    runs,
    sessions: dshSessions(ctx, {log}),
    fleet,
    platform,
    archiveGraceMs,
  });
  const reaper = new Reaper({reap: now => service.reap(now), platform});
  const backend = new ServingBackend({
    register: definition => ctx.fleet.serve(definition),
    runs,
    service,
    fleet,
    log,
  });
  const close = async (): Promise<void> => {
    backend.close();
    await reaper.stop();
    await service.close();
  };
  try {
    await service.load();
    ctx.effect(() => close, 'tau-backend runs');
    followArchived(ctx, archived => {
      service.followArchive(archived).catch((error: unknown) => {
        log(`could not follow the archived sessions: ${messageOf(error)}`);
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
  ctx.provide('tauBackend', backend);
}
