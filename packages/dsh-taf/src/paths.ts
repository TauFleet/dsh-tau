/**
 * Where dsh-taf keeps what it keeps, in the dsh home: each plugin's config
 * names the home, and takes its places from here. The runs of TAFs are
 * dsh-arun's, in its own places.
 * @module @sleepymug/dsh-taf/paths
 */

import {isAbsolute, join, resolve} from 'node:path';

/** The places in a dsh home that dsh-taf uses. */
export interface TafPaths {
  /** The dsh home, absolute. */
  home: string;
  /** dsh-taf's own folder in it. */
  taf: string;
  /** The TAFs registered with dsh-taf, each a folder by its name. */
  tafs: string;
}

/**
 * The places in a dsh home, as a plugin's config names it.
 * @param plugin - the plugin whose config it is, which a mistaken one names.
 */
export function tafPaths(dshHome: unknown, plugin: string): TafPaths {
  if (typeof dshHome !== 'string' || !isAbsolute(dshHome)) {
    throw new Error(
      `${plugin}: its config names dshHome, the dsh home, an absolute path`,
    );
  }
  const home = resolve(dshHome);
  const taf = join(home, 'taf');
  return {home, taf, tafs: join(taf, 'tafs')};
}
