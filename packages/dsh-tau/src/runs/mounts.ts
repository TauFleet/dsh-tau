/**
 * What a run's box mounts for the files its call gives as references
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/calls.md#references):
 * `vol:<volume>`, a volume of fleet's gateway, by its name or its id, at the
 * file's place, which the agent only reads for an `in`. dsh-tau knows no other
 * scheme.
 * @module @sleepymug/dsh-tau/runs/mounts
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {PlacedFile} from '../harness.ts';
import type {BoxMount} from './ports.ts';

/** What begins the reference of a volume. */
const VOLUME = 'vol:';

/**
 * The volumes that a run's `files` given as references name, each where its box
 * mounts it. Refuses a reference that names no volume, and a volume for what is
 * a file, since a volume is a directory.
 */
export function mountsOf(
  files: Readonly<Record<string, PlacedFile>>,
): BoxMount[] {
  const mounts: BoxMount[] = [];
  for (const [name, {ref, mode, kind, place}] of Object.entries(files)) {
    if (ref === undefined) continue;
    if (!ref.startsWith(VOLUME)) {
      throw refused(
        `${name}: ${ref} is no reference dsh-tau knows, which are ${VOLUME}<volume>, a volume of fleet's gateway`,
      );
    }
    if (kind === 'file') {
      throw refused(`${name}: ${ref} is a directory, where a file goes`);
    }
    const volume = ref.slice(VOLUME.length);
    mounts.push({volume, path: place, readOnly: mode === 'in'});
  }
  return mounts;
}

function refused(why: string): ConnectError {
  return new ConnectError(`dsh-tau: ${why}`, Code.InvalidArgument);
}
