/**
 * What a run's box mounts for the files its call gives as references
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/calls.md#references):
 * `vol:<volume>`, a volume of fleet's gateway, by its name or its id, at the
 * file's place, which the agent only reads for an `in`, and which is empty as
 * the run starts for an `out`, so that all it holds after is the run's. dsh-tau
 * knows no other scheme.
 * @module @sleepymug/dsh-tau/runs/mounts
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {PlacedFile, RunBox} from '../harness.ts';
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
        `${name}: dsh-tau cannot find ${ref}: it takes only ${VOLUME}<volume>, a volume of fleet's gateway; a path that begins so is given as ./${ref}`,
      );
    }
    if (kind === 'file') {
      throw refused(
        `${name}: ${ref} is a volume, a directory, where a file goes`,
      );
    }
    const volume = ref.slice(VOLUME.length);
    mounts.push({volume, path: place, readOnly: mode === 'in'});
  }
  return mounts;
}

/**
 * Refuse a run, `box` its box, which nothing of the run is in yet, if a volume
 * given for an `out` of its `files` holds something already.
 */
export async function needEmptyOuts(
  files: Readonly<Record<string, PlacedFile>>,
  box: RunBox,
  signal: AbortSignal,
): Promise<void> {
  for (const [name, {ref, mode, place}] of Object.entries(files)) {
    if (ref === undefined || mode !== 'out') continue;
    const {entries} = await box.api.listDir({path: place}, {signal});
    if (entries.length === 0) continue;
    throw new ConnectError(
      `dsh-tau: ${name}: ${ref} holds something already, as what an earlier run left, and an \`out\` takes an empty volume; ` +
        '`fleet volume create <name>` makes one',
      Code.FailedPrecondition,
    );
  }
}

function refused(why: string): ConnectError {
  return new ConnectError(`dsh-tau: ${why}`, Code.InvalidArgument);
}
