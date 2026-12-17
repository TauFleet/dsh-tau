/**
 * Remove a folder and what it holds, as `rm -rf` does as its owner: each
 * folder in it is first given its owner's write and search permission, which
 * removing what is in it needs, as a requirements folder made read-only lacks.
 * @module @sleepymug/dsh-arun/util/remove
 */

import {chmod, lstat, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';

/** Remove `path`, whatever it holds; nothing there is nothing to do. */
export async function removeTree(path: string): Promise<void> {
  await writable(path);
  await rm(path, {recursive: true, force: true});
}

/** Give the owner write and search permission on each folder under `path`. */
async function writable(path: string): Promise<void> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined || !info.isDirectory()) return;
  if ((info.mode & 0o700) !== 0o700) await chmod(path, info.mode | 0o700);
  for (const name of await readdir(path)) {
    await writable(join(path, name));
  }
}
