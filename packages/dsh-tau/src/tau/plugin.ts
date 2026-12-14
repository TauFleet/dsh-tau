/**
 * tau-backend, the TAU runner (./harness.ts), as a dsh plugin: dsh-tau's
 * cordis.patch.yml mounts it in the profile it is installed in, beside
 * dsh-arun's bundle, whose `ctx.arunBackend` serves it as fleet's service
 * `tau`, for as long as the plugin is loaded: its runs dsh-arun's, each a dsh
 * session with the `tau` agent preset in a box of its own, starting on
 * `ctx.tauModel`'s model; its agents the TAUs registered with it, in dsh-tau's
 * folder of the dsh home. Its config names the dsh home, and the image of a
 * run's box whose TAU asks for none.
 * @module @sleepymug/dsh-tau/tau/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@sleepymug/dsh-arun/services';
import {systemPlatform} from '@sleepymug/dsh-arun/platform';
import {tauPaths} from '../paths.ts';
import type {} from '../services.ts';
import {tauHarness} from './harness.ts';
import {TauStore} from './taus.ts';

export const name = 'tau-backend';
export const inject: string[] = ['arunBackend', 'tauModel'];

export interface Config {
  /** The dsh home, absolute. */
  dshHome: string;
  /**
   * The image a run's box runs whose TAU asks for none, an admitted one's name;
   * the gateway's `default` by default.
   */
  image?: string;
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const paths = tauPaths(config?.dshHome, name);
  const {image} = config;
  if (image !== undefined && (typeof image !== 'string' || image === '')) {
    throw new Error(`${name}: image, if given, is an image's name`);
  }
  // Refused as the gateway refuses the service, as while another dsh of this
  // user's serves `tau`.
  const served = await ctx.arunBackend.serve(
    tauHarness({
      taus: new TauStore(paths.taus),
      model: ctx.tauModel,
      platform: systemPlatform('dsh-tau'),
      ...(image === undefined ? {} : {image}),
    }),
  );
  ctx.effect(
    () => () => {
      served.close();
    },
    'tau service',
  );
}
