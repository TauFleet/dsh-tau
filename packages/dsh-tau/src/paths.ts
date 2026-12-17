/**
 * Where dsh-arun keeps what it keeps, in the dsh home: each plugin's config
 * names the home, and takes its places from here.
 * @module @sleepymug/dsh-arun/paths
 */

import {isAbsolute, join, resolve} from 'node:path';

/** The places in a dsh home that dsh-arun uses. */
export interface ArunPaths {
  /** The dsh home, absolute. */
  home: string;
  /** dsh-arun's own folder in it. */
  arun: string;
  /** The registry of the runs, with a folder for each. */
  runs: string;
  /**
   * The folder the runs of boxes that are no run's here are in, the dsh
   * workspace the web UI lists them under.
   */
  boxes: string;
}

/**
 * The places in a dsh home, as a plugin's config names it.
 * @param plugin - the plugin whose config it is, which a mistaken one names.
 */
export function arunPaths(dshHome: unknown, plugin: string): ArunPaths {
  if (typeof dshHome !== 'string' || !isAbsolute(dshHome)) {
    throw new Error(
      `${plugin}: its config names dshHome, the dsh home, an absolute path`,
    );
  }
  const home = resolve(dshHome);
  const arun = join(home, 'arun');
  return {
    home,
    arun,
    runs: join(arun, 'runs'),
    boxes: join(arun, 'boxes'),
  };
}
