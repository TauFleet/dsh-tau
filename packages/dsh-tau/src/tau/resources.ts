/**
 * Explicit host resources, snapshotted per run and copied at their original
 * paths.
 */
import {createHash} from 'node:crypto';
import {createReadStream, createWriteStream} from 'node:fs';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
} from 'node:fs/promises';
import {basename, dirname, join, posix} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {FileType} from '@sleepymug/fleet-protocol/box';
import {packTree} from '@sleepymug/fleet-protocol/pack';
import type {FleetBoxPort} from './ports.ts';

/**
 * The persisted manifest; archive names are derived, never supplied by callers.
 */
export interface ResourceSnapshot {
  version: 1;
  entries: Array<{path: string; sha256: string}>;
}

const PROTECTED = [
  '/tau',
  '/fleet',
  '/run',
  '/proc',
  '/sys',
  '/dev',
  '/etc',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
];

function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

/** Validate explicit, non-overlapping absolute paths; no implicit discovery. */
export function validateResourceRoots(roots: readonly string[]): void {
  if (!Array.isArray(roots)) throw new Error('resourceRoots must be an array');
  for (const [i, root] of roots.entries()) {
    if (
      typeof root !== 'string' ||
      !posix.isAbsolute(root) ||
      root === '/' ||
      posix.normalize(root) !== root ||
      root.endsWith('/')
    ) {
      throw new Error(
        'resourceRoots must contain normalized absolute file or directory paths',
      );
    }
    if (root.split('/').some(part => ['.git', '.ssh', '.aws'].includes(part))) {
      throw new Error(
        `resource root enters excluded metadata or credentials: ${root}`,
      );
    }
    if (PROTECTED.some(path => overlaps(root, path))) {
      throw new Error(
        `resource root overlaps a managed or system directory: ${root}`,
      );
    }
    if (roots.slice(0, i).some(path => overlaps(root, path))) {
      throw new Error(`overlapping resource roots: ${root}`);
    }
  }
}

function checkName(path: string): void {
  const name = basename(path);
  if (
    [
      '.git',
      'node_modules',
      '.ssh',
      '.aws',
      '.env',
      '.npmrc',
      '.netrc',
      'auth.json',
      'credentials.json',
    ].includes(name) ||
    /^(?:\.env\.|id_(?:rsa|ed25519)|credentials\.|secrets?\.)/u.test(name) ||
    /\.(?:pem|key)$/u.test(name)
  ) {
    throw new Error(
      `resource contains excluded metadata or a possible secret: ${path}`,
    );
  }
}

/**
 * Copy regular content only. Symbolic links, devices and implicit secrets fail
 * closed.
 */
async function copyResource(source: string, target: string): Promise<void> {
  checkName(source);
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    throw new Error(`resource symbolic links are unsupported: ${source}`);
  }
  if (info.isDirectory()) {
    await mkdir(target);
    for (const name of await readdir(source)) {
      await copyResource(join(source, name), join(target, name));
    }
  } else if (info.isFile()) {
    await copyFile(source, target);
  } else {
    throw new Error(`resource is not a regular file or directory: ${source}`);
  }
  // Preserve file executability; staged directories retain owner traversal and
  // write permission so cleanup also works for read-only source directories.
  await chmod(target, (info.mode & 0o777) | (info.isDirectory() ? 0o700 : 0));
}

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

/**
 * Snapshot before a run starts. Declare minimal skills/framework roots, not a
 * whole
 * repository. Caller-approved sources must stay stable while being copied; the
 * resulting archives, not these live sources, are used on every reconstruction.
 */
export async function snapshotResources(
  roots: readonly string[],
  runDir: string,
): Promise<ResourceSnapshot | undefined> {
  validateResourceRoots(roots);
  if (roots.length === 0) return undefined;
  const runRoot = await realpath(runDir);
  if (roots.some(root => overlaps(root, runRoot))) {
    throw new Error('resource roots must not overlap their run storage');
  }
  const destination = join(runDir, 'resources');
  // Do not replace an existing snapshot, even when called accidentally twice.
  await mkdir(destination, {mode: 0o700});
  const entries: ResourceSnapshot['entries'] = [];
  for (const [i, root] of roots.entries()) {
    if ((await realpath(root)) !== root) {
      throw new Error(`resource path contains a symbolic link: ${root}`);
    }
    const stage = await mkdtemp(join(runDir, '.resource-'));
    try {
      await copyResource(root, join(stage, basename(root)));
      const archive = join(destination, `${i}.tar`);
      await pipeline(
        packTree(stage),
        createWriteStream(`${archive}.tmp`, {flags: 'wx', mode: 0o600}),
      );
      await rename(`${archive}.tmp`, archive);
      entries.push({path: root, sha256: await digest(archive)});
    } finally {
      // stage is the exact mkdtemp result beneath this run, never a source
      // path.
      await rm(stage, {recursive: true, force: true});
    }
  }
  return {version: 1, entries};
}

/**
 * Install only into absent targets with no symlink-bearing parent in the box.
 */
async function checkTarget(box: FleetBoxPort, path: string): Promise<void> {
  const parts = path.split('/').filter(Boolean);
  let prefix = '';
  for (const [i, part] of parts.entries()) {
    prefix += `/${part}`;
    const {info} = await box.api.stat({path: prefix, follow: false});
    if (info === undefined) continue;
    if (i === parts.length - 1) {
      throw new Error(`resource target already exists in the box: ${path}`);
    }
    if (info.type !== FileType.DIRECTORY) {
      throw new Error(
        `resource target has a non-directory or symbolic-link parent: ${prefix}`,
      );
    }
  }
}

/**
 * Verify all saved bytes before installing anything; never reread host sources.
 */
export async function installResources(
  snapshot: ResourceSnapshot | undefined,
  runDir: string,
  box: FleetBoxPort,
): Promise<void> {
  if (snapshot === undefined) return;
  if (snapshot.version !== 1 || !Array.isArray(snapshot.entries)) {
    throw new Error('unsupported resource snapshot');
  }
  validateResourceRoots(snapshot.entries.map(entry => entry.path));
  for (const [i, entry] of snapshot.entries.entries()) {
    if (
      !/^[0-9a-f]{64}$/u.test(entry.sha256) ||
      (await digest(join(runDir, 'resources', `${i}.tar`))) !== entry.sha256
    ) {
      throw new Error(`resource snapshot digest mismatch: ${entry.path}`);
    }
    await checkTarget(box, entry.path);
  }
  // Installation occurs before init/model execution, while the fresh box has no
  // untrusted writers. Do not reuse this as a concurrent live overlay
  // operation.
  for (const [i, entry] of snapshot.entries.entries()) {
    await box.put(
      createReadStream(join(runDir, 'resources', `${i}.tar`)),
      dirname(entry.path),
    );
  }
}
