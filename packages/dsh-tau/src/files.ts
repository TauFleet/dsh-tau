/**
 * A run's files, the way in and the way out, for a harness's `admit` and
 * `collect` (../harness.ts): `admitFiles`, a call checked against its agent,
 * and its files laid out in the run's folder where the box has them, as the
 * harness places each; and `fetchOutputs`, what the run gives back, got from
 * the box, each output what is at its place, less what the harness leaves
 * out, with its symlinks repaired, if the harness asks.
 * @module @sleepymug/dsh-tau/files
 */

import {
  lstat,
  mkdir,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
} from 'node:fs/promises';
import {dirname, join, posix, relative, sep} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  type Agent,
  type CallFile,
  type Envelope,
  expansion,
  hasInput,
  hasOutput,
  type Json,
  scopeOfCall,
} from '@sleepymug/tau/api';
import {type Admitted, admitCall, placesUnder} from '@sleepymug/tau/backend';
import {unpackCall} from '@sleepymug/tau/wire-tar';
import {FileType} from '@sleepymug/fleet-protocol/box';
import {unpackTree} from '@sleepymug/fleet-protocol/pack';
import type {CollectBox, Outputs, PlacedFile} from './harness.ts';
import {removeTree} from './util/remove.ts';

/** A call admitted, its files where the box will have them. */
export interface AdmittedFiles {
  /** The call, checked against its agent. */
  readonly envelope: Envelope;
  /** Where the box has each file, by its name. */
  readonly places: Readonly<Record<string, string>>;
  /** The args, their placeholders expanded with the places in the box. */
  readonly args: Readonly<Record<string, Json>>;
  /**
   * Each file of the call, with its place and what `agent` says it is, as a
   * run's plan has it.
   */
  readonly files: Readonly<Record<string, PlacedFile>>;
}

/**
 * Admit `call`, tau's archive of a call of `agent`: check it, as tau's
 * backend helpers do, and lay its files out in `layout`, a folder of the run's,
 * as the box will have it at its root, each at the place in the box
 * `placeOf` gives, knowing every file of the call, which may refuse a file by
 * throwing. A place may lie in another's, as a file in a folder another file
 * is: each goes in after the one it lies in, and a place what that one holds
 * already is refused. A file given as a reference has a place, and nothing laid
 * out there, since dsh-tau mounts it in the box (./runs/mounts.ts).
 */
export async function admitFiles(
  call: AsyncIterable<Uint8Array>,
  agent: Agent,
  layout: string,
  placeOf: (name: string, file: CallFile, files: Envelope['files']) => string,
): Promise<AdmittedFiles> {
  const staging = `${layout}.call`;
  let admitted: Admitted | undefined;
  let staged: Record<string, string> = {};
  const places: Record<string, string> = {};
  try {
    await unpackCall(call, {
      place(given) {
        admitted = admitCall(given, agent);
        const {files} = admitted.envelope;
        for (const [name, file] of Object.entries(files)) {
          places[name] = placeOf(name, file, files);
        }
        staged = placesUnder(staging, admitted.envelope);
        return staged;
      },
    });
    const placed = (admitted as Admitted).place(staged);
    const {envelope} = placed;
    await layOut(envelope, staged, places, layout);
    const {args} = expansion(
      envelope.args,
      scopeOfCall(agent, envelope),
      name => places[name] as string,
    );
    const files = placedFiles(envelope, agent.files, places);
    return {envelope, places, args, files};
  } finally {
    await removeTree(staging);
  }
}

/**
 * Lay the files of a call out in `layout`, each at its place there: what is
 * `staged` of it, by its name, for a file whose content came, and an empty
 * folder for an `out` that is one. One place may lie in another's, so each goes
 * in after any it lies in.
 */
async function layOut(
  {files}: Envelope,
  staged: Readonly<Record<string, string>>,
  places: Readonly<Record<string, string>>,
  layout: string,
): Promise<void> {
  const outerFirst = Object.entries(places).sort(
    ([, a], [, b]) => depth(a) - depth(b),
  );
  for (const [name, place] of outerFirst) {
    const file = files[name] as CallFile;
    const at = join(layout, place);
    await mkdir(dirname(at), {recursive: true});
    if (await exists(at)) {
      throw new Error(
        `${name}: its place, ${place}, holds something already, of another file of the call`,
      );
    }
    // Nothing for a file given as a reference, which the box mounts.
    if (hasInput(file)) {
      await rename(staged[name] as string, at);
    } else if (hasOutput(file) && file.kind === 'dir') {
      await mkdir(at);
    }
  }
}

/**
 * Each file of a call, as `envelope` has it, with what its agent's
 * declaration, in `declared`, says it is, and its place in the box, in
 * `places`, as a run's plan has it.
 */
function placedFiles(
  envelope: Envelope,
  declared: {readonly [name: string]: {readonly description?: string}},
  places: Readonly<Record<string, string>>,
): Record<string, PlacedFile> {
  return Object.fromEntries(
    Object.entries(envelope.files).map(([name, file]) => {
      const description = declared[name]?.description;
      const place = places[name] as string;
      return [
        name,
        description === undefined
          ? {...file, place}
          : {...file, description, place},
      ];
    }),
  );
}

/** What `fetchOutputs` does with each output, beside getting it. */
export interface FetchOptions {
  /**
   * What of an output it leaves out: given the output's file's name and a
   * path in it, `/`-separated, whether to leave that path out, and all it
   * holds.
   */
  readonly leave?: (file: string, path: string) => boolean;
  /**
   * `repair`: each symlink in an output that tau would refuse, as one a tool
   * made, made one it takes: a symlink to an absolute path in the output
   * leads there relatively, and one that still leads to nothing in the output
   * is left out.
   */
  readonly links?: 'repair';
}

/**
 * Get each output of a run from its box into `into`, at its place there, as
 * `collect` does by default: what is at each `out` and `replace` file's place
 * in the box, but one given as a reference, as `options` says.
 * @returns where each output is, by its file's name.
 */
export async function fetchOutputs(
  box: CollectBox,
  files: Readonly<Record<string, Pick<PlacedFile, 'mode' | 'ref' | 'place'>>>,
  into: string,
  options: FetchOptions = {},
): Promise<Outputs> {
  const outputs: Record<string, string> = {};
  for (const [name, file] of Object.entries(files)) {
    if (!hasOutput(file)) continue;
    const {place} = file;
    const at = join(into, place);
    outputs[name] = at;
    if (!(await fetch(box, place, into))) continue;
    const {leave, links} = options;
    if (leave !== undefined) {
      await leaveOut(at, '', path => leave(name, path));
    }
    if (links === 'repair') await repairLinks(at, place);
  }
  return outputs;
}

/**
 * Get what is at `place` in the box into `into`, at the same path there: a
 * folder's contents, a file under its own name.
 * @returns whether anything is there.
 */
async function fetch(
  box: CollectBox,
  place: string,
  into: string,
): Promise<boolean> {
  const {info} = await box.api.stat({path: place});
  if (info === undefined) return false;
  const to =
    info.type === FileType.DIRECTORY
      ? join(into, place)
      : join(into, posix.dirname(place));
  await mkdir(to, {recursive: true});
  try {
    await unpackTree(box.get(place), to, {
      what: `what the agent left at ${place}`,
    });
  } catch (error) {
    if (error instanceof ConnectError && error.code === Code.NotFound) {
      return false;
    }
    throw error;
  }
  return true;
}

/** Remove what under `dir`, at `path` in an output, `leave` says. */
async function leaveOut(
  dir: string,
  path: string,
  leave: (path: string) => boolean,
): Promise<void> {
  const info = await lstat(dir);
  if (!info.isDirectory()) return;
  for (const name of await readdir(dir)) {
    const inner = path === '' ? name : `${path}/${name}`;
    const at = join(dir, name);
    if (leave(inner)) {
      await removeTree(at);
    } else {
      await leaveOut(at, inner, leave);
    }
  }
}

/**
 * Repair the symlinks of the output at `root` on this host, which is at
 * `place` in the box: one to an absolute path in the output leads there
 * relatively; then one that leads to nothing in the output is removed.
 */
async function repairLinks(root: string, place: string): Promise<void> {
  const links = await linksUnder(root);
  for (const link of links) {
    const target = await readlink(link);
    if (!posix.isAbsolute(target)) continue;
    if (target !== place && !target.startsWith(`${place}/`)) continue;
    const at = posix.join(place, ...relative(root, link).split(sep));
    await rm(link);
    await symlink(posix.relative(posix.dirname(at), target) || '.', link);
  }
  const real = await realpath(root);
  for (const link of links) {
    const reached = await realpath(link).catch(() => undefined);
    if (
      reached === undefined ||
      (reached !== real && !reached.startsWith(`${real}${sep}`))
    ) {
      await rm(link);
    }
  }
}

/** Every symlink under `dir`, not followed. */
async function linksUnder(dir: string): Promise<string[]> {
  const info = await lstat(dir);
  if (info.isSymbolicLink()) return [dir];
  if (!info.isDirectory()) return [];
  const found: string[] = [];
  for (const name of await readdir(dir)) {
    found.push(...(await linksUnder(join(dir, name))));
  }
  return found;
}

/** How many folders deep a place in the box is. */
function depth(place: string): number {
  return place.split('/').length;
}

/** Whether anything is at `path`, a symlink itself included. */
async function exists(path: string): Promise<boolean> {
  const info = await lstat(path).catch(() => undefined);
  return info !== undefined;
}
