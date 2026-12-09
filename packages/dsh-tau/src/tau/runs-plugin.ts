/**
 * tau-runs, the runs of taus and their boxes (./runs.ts), as a dsh plugin
 * that provides them as `ctx.tauRuns`, for dsh-tau's world (../world/) and
 * the tau backend (./plugin.ts). It builds on fleet's gateway, which keeps
 * the boxes, through its client, at the gateway's address, and nothing of
 * dsh's, so it loads before dsh's session controller, which needs the
 * world's `ctx.fs`. Its config names the dsh home, where it keeps the
 * registry; the image of a run's box, the gateway's default without it; and
 * how long a box, started, runs while nothing
 * occupies it before it is stopped. It prints what it does on dsh's stderr
 * (../platform.ts). As it unloads, when dsh exits, it stops the boxes
 * started, which nothing uses after, and closes its client.
 * @module @sleepymug/dsh-tau/tau/runs-plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import {Fleet} from '@sleepymug/fleet';
import {tauPaths} from '../paths.ts';
import {systemPlatform} from '../platform.ts';
import type {} from '../services.ts';
import {fleetOf} from './fleet.ts';
import {Registry} from './registry.ts';
import {TauRuns} from './runs.ts';
import {validateResourceRoots} from './resources.ts';

export const name = 'tau-runs';

export interface Config {
  /** The dsh home, absolute. */
  dshHome: string;
  /** The image a run's box runs; the gateway's default by default. */
  image?: string;
  /**
   * How long a box, started, runs while nothing occupies it before it is
   * stopped, in milliseconds; a minute by default.
   */
  idleStopMs?: number;
  /**
   * Explicit absolute resource files/directories, copied at the same paths.
   * Use minimal skills/framework roots. Metadata, possible secret filenames,
   * symlinks, overlaps and existing box targets are rejected. No live mounts.
   */
  resourceRoots?: string[];
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const paths = tauPaths(config?.dshHome, name);
  const {idleStopMs, image, resourceRoots} = config;
  validateResourceRoots(resourceRoots === undefined ? [] : resourceRoots);
  if (
    idleStopMs !== undefined &&
    (typeof idleStopMs !== 'number' ||
      !Number.isFinite(idleStopMs) ||
      idleStopMs < 0)
  ) {
    throw new Error(
      `${name}: idleStopMs, if given, is a number of milliseconds, 0 or more`,
    );
  }
  if (image !== undefined && (typeof image !== 'string' || image === '')) {
    throw new Error(`${name}: image, if given, is an image's name`);
  }
  const platform = systemPlatform();
  // At the gateway's address, as the fleet SDK finds it.
  const client = await Fleet.connect({log: platform.log});
  ctx.effect(() => () => client.close(), 'fleet client');
  const runs = new TauRuns({
    registry: new Registry(paths.runs),
    fleet: fleetOf(client),
    platform,
    ...(idleStopMs === undefined ? {} : {idleStopMs}),
    ...(image === undefined ? {} : {image}),
    ...(resourceRoots === undefined ? {} : {resourceRoots}),
  });
  await runs.load();
  ctx.provide('tauRuns', runs);
  ctx.provide('fleet', client);
  ctx.effect(() => () => runs.close(), 'tau-runs boxes');
}
