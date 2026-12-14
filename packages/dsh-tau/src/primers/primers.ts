/**
 * tau's primers as dsh skills: TAU.md, what a tau takes and what a run of one
 * promises, and TAU_DEV.md, how to make one, as tau's library has them, each
 * followed by dsh-tau's addition, in its `primers/`, what it does of them as a
 * backend: what a tau asks of it in `backends`
 * (https://github.com/TauFleet/tau/blob/main/docs/spec/metadata.md) is its
 * addition to TAU_DEV.md's alone. Every session that works on the host has
 * them (./plugin.ts), and dsh-arun's box-prompt hides them, the host's, from a
 * run: a tau's session reads them in its box, where the box's layout puts them
 * (../tau/placement.ts).
 * @module @sleepymug/dsh-tau/primers/primers
 */

import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {DEV_PRIMER, PRIMER} from '../tau/layout.ts';

/** One of tau's primers, as a dsh skill. */
export interface Primer {
  /** The skill's name. */
  name: string;
  /**
   * What the skill catalog says of it, for the model to tell when to load it.
   */
  description: string;
  /** tau's file, by its module specifier. */
  specifier: string;
  /** dsh-tau's addition, which follows it, by its file's name in `primers/`. */
  addition: string;
  /** Where a tau's box has it. */
  box: string;
}

/** tau's primers, TAU.md and TAU_DEV.md, as the skills tau and tau-dev. */
export const PRIMERS: readonly Primer[] = [
  {
    name: 'tau',
    description:
      'What a TAU, an agent packaged as a directory, takes, and what a run of one promises. Load it before you run a TAU with the `tau` command.',
    specifier: '@sleepymug/tau/TAU.md',
    addition: 'TAU.md',
    box: PRIMER,
  },
  {
    name: 'tau-dev',
    description:
      'How to make a TAU: its directory, tau.json, prompt, programs, skills and init. Load it before you make or change a TAU.',
    specifier: '@sleepymug/tau/TAU_DEV.md',
    addition: 'TAU_DEV.md',
    box: DEV_PRIMER,
  },
];

/** Where a primer is, as tau's library has it. */
export function pathOf({specifier}: Primer): string {
  return fileURLToPath(import.meta.resolve(specifier));
}

/** What a primer says: tau's file, then dsh-tau's addition. */
export function textOf(primer: Primer): string {
  const addition = new URL(`../../primers/${primer.addition}`, import.meta.url);
  return readFileSync(pathOf(primer), 'utf8') + readFileSync(addition, 'utf8');
}
