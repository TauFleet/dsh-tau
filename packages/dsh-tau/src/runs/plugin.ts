/**
 * tau-runs, the runs and their boxes (./runs.ts), as a dsh plugin that
 * provides them as `ctx.tauRuns`, for the box world (../world/), the presets'
 * plugins (../preset/) and the backend (../backend/plugin.ts); and the client
 * of fleet's gateway, as `ctx.fleet`. It builds on fleet's gateway, which keeps
 * the boxes, through its client, at the gateway's address, and nothing of
 * dsh's, so it loads before dsh's session controller, which needs the world's
 * `ctx.fs`. Its config names the dsh home, where it keeps the registry, and how
 * long a box, started, runs while nothing occupies it before it is stopped. It
 * prints what it does on dsh's stderr (../platform.ts). As it unloads, when dsh
 * exits, it stops the boxes started, which nothing uses after, and closes its
 * client.
 * @module @sleepymug/dsh-tau/runs/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import {Fleet} from '@sleepymug/fleet';
import {tauPaths} from '../paths.ts';
import {systemPlatform} from '../platform.ts';
import {serviceId} from '../service-id.ts';
import type {} from '../services.ts';
import {fleetOf} from './fleet.ts';
import {Registry} from './registry.ts';
import {Runs} from './runs.ts';

export const name = 'tau-runs';

export interface Config {
  /** The dsh home, absolute. */
  dshHome: string;
  /**
   * How long a box, started, runs while nothing occupies it before it is
   * stopped, in milliseconds; a minute by default.
   */
  idleStopMs?: number;
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const paths = tauPaths(config?.dshHome, name);
  const {idleStopMs} = config;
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
  const platform = systemPlatform();
  // At the gateway's address, as the fleet SDK finds it.
  const client = await Fleet.connect({log: platform.log});
  ctx.effect(() => () => client.close(), 'fleet client');
  const runs = new Runs({
    registry: new Registry(paths.runs),
    fleet: fleetOf(client),
    platform,
    serviceId: await serviceId(paths.serviceId, platform),
    boxesProject: paths.boxes,
    ...(idleStopMs === undefined ? {} : {idleStopMs}),
  });
  await runs.load();
  ctx.provide('tauRuns', runs);
  ctx.provide('fleet', client);
  ctx.effect(() => () => runs.close(), 'tau-runs boxes');
}
