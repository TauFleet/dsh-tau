/**
 * taf-backend, the TAF runner (./harness.ts), as a dsh plugin: dsh-taf's
 * cordis.patch.yml mounts it in the profile it is installed in, beside
 * dsh-arun's bundle, whose `ctx.arunBackend` serves it as fleet's service
 * `taf`, for as long as the plugin is loaded: its runs dsh-arun's, each a dsh
 * session with the `taf` agent preset in a box of its own, starting on
 * `ctx.tafModel`'s model; its agents the TAFs registered with it, in dsh-taf's
 * folder of the dsh home. Its config names the dsh home, and the image of a
 * run's box whose TAF asks for none.
 * @module @sleepymug/dsh-taf/taf/plugin
 */

import type {Context} from '@deepseek-ai/cordis';
import type {} from '@sleepymug/dsh-arun/services';
import {systemPlatform} from '@sleepymug/dsh-arun/platform';
import {tafPaths} from '../paths.ts';
import type {} from '../services.ts';
import {tafHarness} from './harness.ts';
import {TafStore} from './tafs.ts';

export const name = 'taf-backend';
export const inject: string[] = ['arunBackend', 'tafModel'];

export interface Config {
  /** The dsh home, absolute. */
  dshHome: string;
  /**
   * The image a run's box runs whose TAF asks for none, an admitted one's name;
   * the gateway's `default` by default.
   */
  image?: string;
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const paths = tafPaths(config?.dshHome, name);
  const {image} = config;
  if (image !== undefined && (typeof image !== 'string' || image === '')) {
    throw new Error(`${name}: image, if given, is an image's name`);
  }
  // Refused as the gateway refuses the service, as while another dsh of this
  // user's serves `taf`.
  const served = await ctx.arunBackend.serve(
    tafHarness({
      tafs: new TafStore(paths.tafs),
      model: ctx.tafModel,
      platform: systemPlatform('dsh-taf'),
      ...(image === undefined ? {} : {image}),
    }),
  );
  ctx.effect(
    () => () => {
      served.close();
    },
    'taf service',
  );
}
