/**
 * Where a run of a TAF has its things in its box, which dsh-taf lays out
 * (./placement.ts): each `in` file in /taf/in, each `replace` file in
 * /taf/workspace, the working directory, and each `out` file in /taf/out, under
 * the base name its place keeps, as tau's backend helpers ask, and the TAF's
 * own directory at /taf/self. A file whose base name is taken in its folder is
 * in a folder of its own there, named for the file, with a suffix if that is
 * taken too: notes.md, then extra/notes.md, for the file extra. The run's
 * context is /taf/context.json, which `TAF_CONTEXT` names for every process in
 * the box (https://github.com/TauFleet/tau/blob/main/docs/taf/context.md); and tau's
 * TAF.md, what a TAF is, and TAF_DEV.md, how to make one, for the agent to
 * read, in /taf.
 * @module @sleepymug/dsh-taf/taf/layout
 */

import {posix} from 'node:path';
import type {CallFile, Mode} from '@sleepymug/tau/api';

/** The folder for the files of each mode. */
export const FOLDERS: {readonly [M in Mode]: string} = {
  in: '/taf/in',
  replace: '/taf/workspace',
  out: '/taf/out',
};

/** The TAF's own directory, which `${self}` names. */
export const SELF = '/taf/self';

/** The run's context (https://github.com/TauFleet/tau/blob/main/docs/taf/context.md). */
export const CONTEXT = '/taf/context.json';

/** Names {@link CONTEXT} for every process in the box. */
export const CONTEXT_VARIABLE = 'TAF_CONTEXT';

/**
 * tau's TAF.md, what a TAF is, and what a run of one promises, for the agent to
 * read.
 */
export const PRIMER = '/taf/TAF.md';

/** tau's TAF_DEV.md, how to make a TAF, for the agent to read. */
export const DEV_PRIMER = '/taf/TAF_DEV.md';

/**
 * Where each file of one run is in its box, by its name, asked for each in
 * turn.
 */
export function placer(): (
  name: string,
  file: Pick<CallFile, 'mode' | 'base'>,
) => string {
  // What each folder holds, by name.
  const taken = new Set<string>();
  const take = (mode: Mode, name: string): boolean => {
    const place = posix.join(FOLDERS[mode], name);
    if (taken.has(place)) return false;
    taken.add(place);
    return true;
  };
  return (name, {mode, base}) => {
    if (take(mode, base)) return posix.join(FOLDERS[mode], base);
    for (let suffix = 0; ; suffix++) {
      const folder = suffix === 0 ? name : `${name}-${String(suffix)}`;
      if (take(mode, folder)) return posix.join(FOLDERS[mode], folder, base);
    }
  };
}
