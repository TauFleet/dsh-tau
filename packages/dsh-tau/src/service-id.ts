/**
 * The id every harness's service of a dsh home is served with, by which
 * fleet's gateway knows the service's caps, its runs' among them
 * (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/caps.md):
 * made once, and kept in the home with the runs and what the harnesses keep,
 * so that another home's service by the same name has none of its caps.
 * @module @sleepymug/dsh-tau/service-id
 */

import {mkdir, readFile, rename, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import type {Platform} from './platform.ts';

/** The id kept in `file`, made and kept there if there is none. */
export async function serviceId(
  file: string,
  platform: Pick<Platform, 'newId'>,
): Promise<string> {
  try {
    const kept = await readFile(file, 'utf8');
    return kept.trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const id = platform.newId();
  await mkdir(dirname(file), {recursive: true, mode: 0o700});
  await writeFile(`${file}.tmp`, `${id}\n`, {mode: 0o600});
  await rename(`${file}.tmp`, file);
  return id;
}
