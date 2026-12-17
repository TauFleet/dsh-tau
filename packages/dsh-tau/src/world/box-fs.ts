/**
 * `ctx.fs` of the boxes of runs' sessions: each run's agent preset's own, for
 * its tools, which work on their session's box, and on nothing else.
 *
 * A call that names a path, `resolve` and `lstat`, goes to the box of the
 * session whose agent's turn makes it, whose API serves it as dsh's local
 * file system would there (./box-files.ts): a path in the session's
 * project is in the agent's working directory there, and a
 * relative path without a `cwd` is that folder's. The targets a box gives are
 * keyed by its session, written `arun-box://<session><path>`, while their
 * display and process paths are the plain path in the box, so every call
 * that takes a target goes to the box its key names. A box's failures are
 * `FsError`s.
 *
 * Whatever is no box's is not found, so a session that is not a run's, as
 * one a person gives a run's preset, reaches nothing through it. It has no
 * sandbox mode, so dsh's file tools ask for no wider access: a box is its
 * session's to change. Nothing watches a box's files.
 * @module @sleepymug/dsh-arun/world/box-fs
 */

import {randomUUID} from 'node:crypto';
import {posix} from 'node:path';
import {pathToFileURL} from 'node:url';
import type {Context} from '@deepseek-ai/cordis';
import {FileSystem, FsError, FsTargetKey} from '@deepseek-ai/dsh-fs';
import type {PatchHunk} from '@deepseek-ai/dsh-fs-patch';
import type {
  FsDeleteOutcome,
  FsDirEntry,
  FsEditOutcome,
  FsEditRequest,
  FsInfo,
  FsMoveOutcome,
  FsPathInfo,
  FsTarget,
  FsVersion,
  FsWriteIntent,
  FsWriteOutcome,
} from '@deepseek-ai/dsh-fs';
import type {BoxApi} from '../harness.ts';
import type {Held, RunBoxes} from '../runs/ports.ts';
import type {} from '../services.ts';
import {messageOf} from '../util/error.ts';
import {
  deleteFileIn,
  editTextIn,
  fsError,
  listDirIn,
  lstatIn,
  moveFileIn,
  patchTextIn,
  readBytesIn,
  readRangeIn,
  readTextIn,
  resolveIn,
  statIn,
  writeTextIn,
} from './box-files.ts';

/**
 * How a box's target key begins; the session and the path in its box follow.
 */
export const KEY_PREFIX = 'arun-box://';

/** A box's target: the session whose box it is in, and the path there. */
interface InBox {
  session: string;
  path: string;
}

/** `ctx.fs` of the boxes alone: whatever is no box's is not found. */
export class BoxFileSystem extends FileSystem {
  static inject: string[] = ['arunRuns', 'agents'];

  /** The service's own context, whose agents say whose turn makes a call. */
  protected readonly self: Context;
  /** Which sessions are a run's, and their boxes. */
  protected readonly runs: RunBoxes;

  constructor(ctx: Context) {
    super(ctx);
    this.self = ctx;
    this.runs = ctx.arunRuns;
  }

  override async resolve(
    path: string,
    opts?: {cwd?: string; signal?: AbortSignal},
  ): Promise<FsTarget> {
    const place = this.place(path, opts?.cwd);
    return outward(
      place.session,
      await this.ask(place.session, api =>
        resolveIn(api, place.path, place.cwd),
      ),
    );
  }

  override processPath(target: FsTarget): string {
    return this.boxOf(target).path;
  }

  /** No host file is in a box, which has only what its run puts there. */
  override processPathFromHostPath(_hostPath: string): string | undefined {
    return undefined;
  }

  override fileUrl(target: FsTarget): string {
    return pathToFileURL(this.boxOf(target).path).href;
  }

  override contains(parent: FsTarget, child: FsTarget): boolean {
    const [outer, inner] = [inBox(parent), inBox(child)];
    if (
      outer === undefined ||
      inner === undefined ||
      outer.session !== inner.session
    ) {
      return false;
    }
    const path = posix.relative(outer.path, inner.path);
    return (
      path === '' ||
      (path !== '..' && !path.startsWith('../') && !posix.isAbsolute(path))
    );
  }

  override async stat(target: FsTarget): Promise<FsInfo | undefined> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api => statIn(api, inward(box)));
  }

  override async lstat(
    path: string,
    opts?: {cwd?: string},
  ): Promise<FsPathInfo | undefined> {
    const place = this.place(path, opts?.cwd);
    return await this.ask(place.session, api =>
      lstatIn(api, place.path, place.cwd),
    );
  }

  override async readText(target: FsTarget): Promise<string> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api => readTextIn(api, inward(box)));
  }

  /** A box's text comes in one chunk. */
  override async streamText(target: FsTarget): Promise<AsyncIterable<string>> {
    const text = await this.readText(target);
    return (async function* () {
      yield text;
    })();
  }

  override async readBytes(
    target: FsTarget,
    signal: AbortSignal | undefined,
    maxBytes: number,
  ): Promise<Uint8Array> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api =>
      readBytesIn(api, inward(box), maxBytes),
    );
  }

  override async readByteRange(
    target: FsTarget,
    range: {offset: number; length: number},
  ): Promise<Uint8Array> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api =>
      readRangeIn(api, inward(box), range),
    );
  }

  override async listDir(target: FsTarget): Promise<FsDirEntry[]> {
    const box = this.boxOf(target);
    const entries = await this.ask(box.session, api =>
      listDirIn(api, inward(box)),
    );
    return entries.map(entry => ({
      ...entry,
      target: outward(box.session, entry.target),
    }));
  }

  /** A box's session writes it with no sandbox policy. */
  override async writeText(
    target: FsTarget,
    content: string,
    expected?: FsWriteIntent,
  ): Promise<FsWriteOutcome> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api =>
      writeTextIn(api, inward(box), content, expected),
    );
  }

  override async editText(
    target: FsTarget,
    edit: FsEditRequest,
    expected?: {version: FsVersion},
  ): Promise<FsEditOutcome> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api =>
      editTextIn(api, inward(box), edit, expected),
    );
  }

  override async patchText(
    target: FsTarget,
    hunks: readonly PatchHunk[],
    expected?: {version: FsVersion},
  ): Promise<FsEditOutcome> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api =>
      patchTextIn(api, inward(box), hunks, expected),
    );
  }

  override async deleteFile(
    target: FsTarget,
    expected?: {version: FsVersion},
  ): Promise<FsDeleteOutcome> {
    const box = this.boxOf(target);
    return await this.ask(box.session, api =>
      deleteFileIn(api, inward(box), expected),
    );
  }

  /** Within one box: a box's files are moved by its own API. */
  override async moveFile(
    source: FsTarget,
    destination: FsTarget,
    options: {
      hunks?: readonly PatchHunk[];
      expectedSource?: {version: FsVersion};
      expectedDestination?: FsWriteIntent;
    },
  ): Promise<FsMoveOutcome> {
    const from = this.boxOf(source);
    const to = this.boxOf(destination);
    if (from.session !== to.session) {
      throw new FsError(
        `cannot move "${source.displayPath}" into another box`,
        'FS_IO_ERROR',
      );
    }
    return await this.ask(from.session, api =>
      moveFileIn(api, inward(from), inward(to), options),
    );
  }

  /** The session the call is for, if it is a run's. */
  protected runCaller(): string | undefined {
    const caller = this.self.agents.currentInitiator()?.session.header.id;
    return caller !== undefined && this.runs.runOf(caller) !== undefined
      ? caller
      : undefined;
  }

  /**
   * The box a call naming a path serves from, the box of the session the call
   * is for, which must be a run's, and what its helper is asked.
   */
  private place(
    path: string,
    cwd: string | undefined,
  ): {session: string; path: string; cwd: string} {
    const session = this.runCaller();
    if (session === undefined) throw this.refused();
    // A path in the session's project, where dsh runs its work, is in the
    // agent's working directory in the box; so is a relative path without a
    // folder.
    return {
      session,
      path: this.runs.boxPath(session, path),
      cwd:
        cwd === undefined
          ? (this.runs.cwdOf(session) as string)
          : this.runs.boxPath(session, cwd),
    };
  }

  /** Where a target is, in a box; one that is no box's is not found. */
  private boxOf(target: FsTarget): InBox {
    const box = inBox(target);
    if (box === undefined) throw this.refused();
    return box;
  }

  /**
   * Nothing but a box is here, so whatever else a call names is not found, as a
   * path dsh looks for, such as a skill's, may not be.
   */
  private refused(): FsError {
    return new FsError(
      "no such file here: this file system has only the files of a run's session, in its box",
      'FS_NOT_FOUND',
    );
  }

  /**
   * Ask a session's box, which the call occupies while it runs; the failures
   * become `FsError`s.
   */
  private async ask<T>(
    session: string,
    call: (api: BoxApi) => Promise<T>,
  ): Promise<T> {
    let held: Held | undefined;
    try {
      held = await this.runs.hold(session, {kind: 'file', id: randomUUID()});
    } catch (error) {
      throw new FsError(
        `the box of ${session} cannot be started: ${messageOf(error)}`,
        'FS_IO_ERROR',
        {cause: error},
      );
    }
    if (held === undefined) {
      throw new FsError(
        `${session} is not a run's session, so it has no box`,
        'FS_NOT_FOUND',
      );
    }
    try {
      return await call(held.box.api);
    } catch (error) {
      throw fsError('reach the box', error);
    } finally {
      held.release();
    }
  }
}

/**
 * A target as dsh is given it: keyed by its box, displayed as the box has it.
 */
function outward(session: string, target: FsTarget): FsTarget {
  return {
    targetKey: FsTargetKey(
      `${KEY_PREFIX}${session}${String(target.targetKey)}`,
    ),
    displayPath: target.displayPath,
  };
}

/** A box's target as the box names it. */
function inward(box: InBox): FsTarget {
  return {targetKey: FsTargetKey(box.path), displayPath: box.path};
}

/** Where a target's key says it is, if in a box. */
function inBox(target: FsTarget): InBox | undefined {
  const key = String(target.targetKey);
  if (!key.startsWith(KEY_PREFIX)) return undefined;
  const rest = key.slice(KEY_PREFIX.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) {
    throw new FsError(`${key} names no path in a box`, 'FS_NOT_FOUND');
  }
  return {session: rest.slice(0, slash), path: rest.slice(slash)};
}

// cordis's loader takes a class plugin as its module's default export.
// eslint-disable-next-line no-restricted-syntax
export default BoxFileSystem;
