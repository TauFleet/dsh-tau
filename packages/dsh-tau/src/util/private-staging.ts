/** Remove only fresh, Host-owned staging trees, including read-only dirs. */
import {chmod, lstat, mkdir, readdir, realpath, rm} from 'node:fs/promises';
import {dirname, isAbsolute, join, resolve} from 'node:path';

/** Opaque cleanup authority created before unpacking any untrusted content. */
export interface PrivateStaging {
  readonly path: string;
}
interface Identity {
  dev: number;
  ino: number;
}
interface Authority {
  parent: string;
  parentIdentity: Identity;
  identity: Identity;
  uid: number;
}
const authorities = new WeakMap<PrivateStaging, Authority>();

function normalizedAbsolute(path: string): boolean {
  return isAbsolute(path) && path !== '/' && resolve(path) === path;
}

/**
 * Reserve a fresh direct child of a verified private Host directory.
 * Existing paths are never adopted: caller data cannot become staging.
 * Host staging has no concurrent writers while cleanup runs. This is not a
 * filesystem sandbox against hostile same-uid processes racing rename/chmod.
 */
export async function createPrivateStaging(
  path: string,
  parent: string,
): Promise<PrivateStaging> {
  if (
    !normalizedAbsolute(parent) ||
    !normalizedAbsolute(path) ||
    dirname(path) !== parent
  ) {
    throw new Error(
      'private staging requires an absolute controlled child path',
    );
  }
  const uid = process.getuid?.();
  if (uid === undefined) {
    throw new Error('private staging requires POSIX ownership');
  }
  const info = await lstat(parent);
  if (
    !info.isDirectory() ||
    info.isSymbolicLink() ||
    info.uid !== uid ||
    (info.mode & 0o077) !== 0 ||
    (await realpath(parent)) !== parent
  ) {
    throw new Error('private staging parent is not a private owned directory');
  }
  // No recursive mkdir and no EEXIST reuse: this call owns only its new tree.
  await mkdir(path, {mode: 0o700});
  const created = await lstat(path);
  const token: PrivateStaging = Object.freeze({path});
  authorities.set(token, {
    parent,
    parentIdentity: {dev: info.dev, ino: info.ino},
    identity: {dev: created.dev, ino: created.ino},
    uid,
  });
  return token;
}

/** Check the original private root and parent before any chmod or removal. */
async function checkRoot(
  token: PrivateStaging,
  owned: Authority,
): Promise<void> {
  const parent = await lstat(owned.parent);
  const root = await lstat(token.path);
  if (
    !parent.isDirectory() ||
    parent.isSymbolicLink() ||
    parent.uid !== owned.uid ||
    parent.dev !== owned.parentIdentity.dev ||
    parent.ino !== owned.parentIdentity.ino ||
    (parent.mode & 0o077) !== 0 ||
    (await realpath(owned.parent)) !== owned.parent ||
    !root.isDirectory() ||
    root.isSymbolicLink() ||
    root.uid !== owned.uid ||
    root.dev !== owned.identity.dev ||
    root.ino !== owned.identity.ino
  ) {
    throw new Error('private staging root or parent was replaced');
  }
}

/** Repair only directory owner permissions; never traverse a symbolic link. */
async function writableDirectories(path: string, uid: number): Promise<void> {
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isDirectory()) return;
  if (info.uid !== uid) {
    throw new Error('private staging contains a foreign directory');
  }
  await chmod(path, (info.mode & 0o777) | 0o700);
  for (const child of await readdir(path)) {
    await writableDirectories(join(path, child), uid);
  }
}

/**
 * Remove an authorized scratch tree without touching referenced external data.
 * The authority is consumed only after successful removal; a failed cleanup can
 * be retried using the same token, not reconstructed from an arbitrary path.
 */
export async function removePrivateStaging(
  token: PrivateStaging,
): Promise<void> {
  const owned = authorities.get(token);
  if (owned === undefined) {
    throw new Error('no private staging cleanup authority');
  }
  await checkRoot(token, owned);
  await writableDirectories(token.path, owned.uid);
  await checkRoot(token, owned);
  await rm(token.path, {recursive: true, force: true});
  authorities.delete(token);
}
