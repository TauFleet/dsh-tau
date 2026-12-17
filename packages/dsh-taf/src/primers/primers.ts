/**
 * tau's primers as dsh skills: TAF.md, what a TAF takes and what a run of one
 * promises, and TAF_DEV.md, how to make one, as tau's library has them, each
 * followed by dsh-taf's addition, in its `primers/`, what it does of them as a
 * backend: what a TAF asks of it in `backends`
 * (https://github.com/TauFleet/tau/blob/main/docs/spec/metadata.md) is its
 * addition to TAF_DEV.md's alone. Every session that works on the host has
 * them (./plugin.ts), and dsh-arun's box-prompt hides them, the host's, from a
 * run: a TAF's session reads them in its box, where the box's layout puts them
 * (../taf/placement.ts).
 * @module @sleepymug/dsh-taf/primers/primers
 */

import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {DEV_PRIMER, PRIMER} from '../taf/layout.ts';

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
  /** dsh-taf's addition, which follows it, by its file's name in `primers/`. */
  addition: string;
  /** Where a TAF's box has it. */
  box: string;
}

/** tau's primers, TAF.md and TAF_DEV.md, as the skills taf and taf-dev. */
export const PRIMERS: readonly Primer[] = [
  {
    name: 'taf',
    description:
      'What a TAF, an agent packaged as a directory, takes, and what a run of one promises. Load it before you run a TAF with the `tau` command.',
    specifier: '@sleepymug/tau/TAF.md',
    addition: 'TAF.md',
    box: PRIMER,
  },
  {
    name: 'taf-dev',
    description:
      'How to make a TAF: its directory, taf.json, prompt, programs, skills and init. Load it before you make or change a TAF.',
    specifier: '@sleepymug/tau/TAF_DEV.md',
    addition: 'TAF_DEV.md',
    box: DEV_PRIMER,
  },
];

/** Where a primer is, as tau's library has it. */
export function pathOf({specifier}: Primer): string {
  return fileURLToPath(import.meta.resolve(specifier));
}

/** What a primer says: tau's file, then dsh-taf's addition. */
export function textOf(primer: Primer): string {
  const addition = new URL(`../../primers/${primer.addition}`, import.meta.url);
  return readFileSync(pathOf(primer), 'utf8') + readFileSync(addition, 'utf8');
}
