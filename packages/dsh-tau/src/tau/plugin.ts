/**
 * tau-backend, the TAU runner (./service.ts), as a dsh plugin: dsh-tau's
 * cordis.patch.yml mounts it in the profile it is installed in. It puts the
 * runner together from the runs of TAUs and their boxes, `ctx.tauRuns`
 * (./runs-plugin.ts), and dsh's sessions (../dsh/sessions.ts), made with the
 * `tau` agent preset; serves it as dsh-tau's service through fleet's gateway,
 * a TAU runner (./tau-service.ts), which the gateway's service `tau` carries
 * runs of TAUs to, from a box's `tau` command, whose runs are those of the
 * run the box is, and from the host's `tau` command, a client of the gateway;
 * and has it follow which sessions dsh archives, whose runs have no box
 * (../dsh/archive.ts), and a tau's session's agent occupy its box while it
 * runs (../dsh/turns.ts); and runs the reaper (./reaper.ts), which archives
 * the session of a run that ended once its archive grace has passed. Its
 * config names the dsh home, and the archive grace.
 * @module @sleepymug/dsh-tau/tau/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import {followArchived} from '../dsh/archive.ts';
import {dshSessions} from '../dsh/sessions.ts';
import {followTurns} from '../dsh/turns.ts';
import {tauPaths} from '../paths.ts';
import {systemPlatform} from '../platform.ts';
import type {} from '../services.ts';
import {messageOf} from '../util/error.ts';
import {Reaper} from './reaper.ts';
import {TauService} from './service.ts';
import {tauService} from './tau-service.ts';

export const name = 'tau-backend';
export const inject: string[] = [
  'tauRuns',
  'fleet',
  'sessionController',
  'workspaceRegistry',
  'agents',
];

/**
 * The agent preset a tau's session has, which dsh-tau's cordis.patch.yml
 * declares.
 */
export const PRESET = 'tau';

export interface Config {
  /** The dsh home, absolute. */
  dshHome: string;
  /**
   * How long an ended run's session stays unarchived, from the run's end or
   * the last use of its box, whichever is later, before the reaper archives
   * it, in milliseconds; 20 minutes by default.
   */
  archiveGraceMs?: number;
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  tauPaths(config?.dshHome, name);
  const {archiveGraceMs} = config;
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
  const service = new TauService({
    runs,
    sessions: dshSessions(ctx, {preset: PRESET, log: platform.log}),
    platform,
    ...(archiveGraceMs === undefined ? {} : {archiveGraceMs}),
  });
  const reaper = new Reaper({reap: now => service.reap(now), platform});
  // The service first: a runner whose service the gateway refuses, as while
  // another TAU runner is registered, watches no runs.
  const registration = await ctx.fleet.serve(
    tauService(
      box => runs.sessionOfBox(box),
      caller => service.backendFor(caller),
    ),
  );
  const close = async (): Promise<void> => {
    registration.close();
    await reaper.stop();
    await service.close();
  };
  try {
    await service.load();
    ctx.effect(() => close, 'tau-backend registration');
    followArchived(ctx, archived => {
      service.followArchive(archived).catch((error: unknown) => {
        platform.log(
          `could not follow the archived sessions: ${messageOf(error)}`,
        );
      });
    });
    followTurns(ctx, runs);
    reaper.start();
  } catch (error) {
    // Unloaded while it started, so nothing else would close the service.
    await close();
    throw error;
  }
}
