/**
 * The tau backend's registry: which box each session has, what its run
 * needs, and how far it went, one JSON file per session in a folder of its
 * own, with a folder of each session's own beside it, which keeps its call
 * and its result. The backend writes an entry once the session's box is set
 * up, so an entry means a box ready to start, and before the dsh session is
 * made; and deletes it first as it forgets the session. So the entry is what
 * makes a session: a folder without one is what a dsh that died while it set
 * a session up, or forgot one, left ({@link Registry.orphans}).
 * @module @sleepymug/dsh-tau/tau/registry
 */

import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {basename, join} from 'node:path';
import type {Envelope} from '@sleepymug/tau/core';
import type {Outcome} from '@sleepymug/tau/core';
import {KeyedQueue} from '../util/queue.ts';
import {FOLDERS} from './layout.ts';
import type {ResourceSnapshot} from './resources.ts';

/**
 * The ids the service mints: `session-` and a UUID, the form dsh's sessions
 * take.
 */
const SESSION_ID =
  /^session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * Who started a run: the host, as a client of fleet's gateway, such as the
 * host's `tau` command, or a session's on the host; or a tau's session, from
 * its box.
 */
export type Caller = {kind: 'host'} | {kind: 'session'; sessionId: string};

/** The host's `tau` command, which reaches every run. */
export const HOST: Caller = {kind: 'host'};

/**
 * In a session's folder: the run's call; the tau it carries, read from it while
 * it is admitted; and the run's result.
 */
export interface SessionFiles {
  folder: string;
  call: string;
  tau: string;
  result: string;
}

/** A session's entry: its box, what its run needs, and how far it went. */
export interface Entry {
  sessionId: string;
  /**
   * Who started the run, who alone, but the host, reaches it; the host for
   * an entry written before callers were.
   */
  caller?: Caller;
  /**
   * The session's box, the gateway's id of it, which a box set up again
   * changes.
   */
  box: string;
  /** What names the run, as its caller gave it. */
  title: string;
  /**
   * The dsh workspace the session is in, which the web UI lists it under,
   * and its working folder: the caller's folder, through symlinks, or a
   * calling session's own project.
   */
  project: string;
  /** The tau's prompt, expanded with where the box has each file. */
  prompt: string;
  /**
   * The tau's init, its command, its placeholders expanded, and the agent's
   * working directory in the box, where it runs (./init.ts); none for a tau
   * without one.
   */
  init?: {command: string; dir: string};
  /**
   * The id the prompt is sent under, so that sending it again is sending it
   * once.
   */
  promptRequestId: string;
  /** When the session was given its prompt, which starts the run. */
  promptedAt?: string;
  /** When the run ended, its agent done, and how. */
  ended?: {at: string; result: Outcome};
  /** When the run's result was first given back. */
  finishedAt?: string;
  /**
   * When its caller released the run, which no caller reaches after; the
   * entry stays, the session unarchived, until the reaper archives the
   * session, and forgets it (../tau/reaper.ts).
   */
  releasedAt?: string;
  /**
   * When the session was first seen archived, by a person or the reaper; kept
   * when it is unarchived, so that the reaper leaves it be from then on.
   */
  archivedAt?: string;
  /**
   * When the box was last left by what used it after the run ended, such as
   * a box terminal, which starts the archive grace again.
   */
  usedAt?: string;
  /**
   * When the box was last set up again from the call, its box having gone,
   * which the agent is told of once (./reset.ts).
   */
  resetAt?: string;
  /**
   * Each file of the run, by name, as the call has it, checked against the tau:
   * its mode, its kind, and its base name; what `tau.json` says it is, for a
   * file it declares; and where the box has it, as its layout placed it, which
   * an entry written before it did lacks.
   */
  files: {
    [name: string]: Envelope['files'][string] & {
      description?: string;
      place?: string;
    };
  };
  /** The agent's working directory in the box, as its layout placed it. */
  cwd: string;
  /**
   * The names of the tau's skills; none for an entry written before they were
   * kept.
   */
  skills?: readonly string[];
  /** Immutable resources/<index>.tar archives kept in this run's folder. */
  resources?: ResourceSnapshot;
  createdAt: string;
}

/** The sessions' entries, one JSON file each in a folder. */
export class Registry {
  /** Each session's writes, one after another. */
  private readonly writes = new KeyedQueue<string>();

  /** @param dir - the folder of the entries, made when the first is written. */
  constructor(private readonly dir: string) {}

  /** Write a session's entry, whole or not at all. */
  async put(entry: Entry): Promise<void> {
    await this.writes.run(entry.sessionId, () => this.write(entry));
  }

  private async write(entry: Entry): Promise<void> {
    await mkdir(this.dir, {recursive: true, mode: 0o700});
    const file = this.file(entry.sessionId);
    await writeFile(`${file}.tmp`, `${JSON.stringify(entry, null, 2)}\n`, {
      mode: 0o600,
    });
    await rename(`${file}.tmp`, file);
  }

  /**
   * Change a session's entry as `change` says, or as it says of the entry,
   * written whole, after the session's other writes; a session without one
   * fails.
   */
  async update(
    sessionId: string,
    change:
      | Partial<Omit<Entry, 'sessionId'>>
      | ((entry: Entry) => Partial<Omit<Entry, 'sessionId'>>),
  ): Promise<Entry> {
    return await this.writes.run(sessionId, async () => {
      const current = await this.get(sessionId);
      const entry = {
        ...current,
        ...(typeof change === 'function' ? change(current) : change),
      };
      await this.write(entry);
      return entry;
    });
  }

  /** A session's entry; a session without one fails. */
  async get(sessionId: string): Promise<Entry> {
    const entry = await this.find(sessionId);
    if (entry === undefined) {
      throw new Error(`dsh-tau: no tau session ${sessionId}`);
    }
    return entry;
  }

  /**
   * A session's entry, or undefined for a session without one, such as any dsh
   * session not a tau's.
   */
  async find(sessionId: string): Promise<Entry | undefined> {
    if (!SESSION_ID.test(sessionId)) return undefined;
    try {
      const entry = JSON.parse(
        await readFile(this.file(sessionId), 'utf8'),
      ) as Omit<Entry, 'cwd' | 'title'> & Partial<Entry> & {tauDir?: string};
      // What an entry written before the layout reported them, or before runs
      // had titles, has.
      return {
        ...entry,
        title: entry.title ?? basename(entry.tauDir ?? 'tau'),
        cwd: entry.cwd ?? FOLDERS.replace,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  /** The ids of the sessions with an entry. */
  async list(): Promise<string[]> {
    const names = await readdir(this.dir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    return names
      .filter(name => name.endsWith('.json'))
      .map(name => name.slice(0, -'.json'.length))
      .filter(id => SESSION_ID.test(id));
  }

  /** Every session's entry, oldest first. */
  async entries(): Promise<Entry[]> {
    const entries = await Promise.all(
      (await this.list()).map(sessionId => this.find(sessionId)),
    );
    return entries
      .filter(entry => entry !== undefined)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * The ids of the sessions with a folder and no entry, which a dsh that died
   * while it set them up, or forgot them, left.
   */
  async orphans(): Promise<string[]> {
    const names = await readdir(this.dir).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    const entries = new Set(
      names
        .filter(name => name.endsWith('.json'))
        .map(name => name.slice(0, -'.json'.length)),
    );
    return names.filter(name => SESSION_ID.test(name) && !entries.has(name));
  }

  /**
   * Forget a session, its entry, and then its folder; one without either is
   * forgotten already.
   */
  async delete(sessionId: string): Promise<void> {
    await this.writes.run(sessionId, async () => {
      await rm(this.file(sessionId), {force: true});
      await rm(this.files(sessionId).folder, {recursive: true, force: true});
    });
  }

  /** The folder of a session's own, beside its entry, and what it keeps. */
  files(sessionId: string): SessionFiles {
    if (!SESSION_ID.test(sessionId)) {
      throw new Error(`dsh-tau: no tau session ${sessionId}`);
    }
    const folder = join(this.dir, sessionId);
    return {
      folder,
      call: join(folder, 'call.tar'),
      tau: join(folder, 'self'),
      result: join(folder, 'result.tar'),
    };
  }

  /**
   * An entry's file, for an id of the form the service mints, which is what
   * makes it a file name.
   */
  private file(sessionId: string): string {
    if (!SESSION_ID.test(sessionId)) {
      throw new Error(`dsh-tau: no tau session ${sessionId}`);
    }
    return join(this.dir, `${sessionId}.json`);
  }
}
