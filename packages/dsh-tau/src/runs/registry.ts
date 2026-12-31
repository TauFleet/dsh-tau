/**
 * The runs' registry: which box each run's session has, what its run needs,
 * and how far it went, one JSON file per session in a folder of its own, with
 * a folder of each session's own beside it, which keeps what its harness keeps
 * and the run's result. The runs write an entry once the session's box is set
 * up, so an entry means a box ready to start, and before the dsh session is
 * made; and delete it first as they forget the session. So the entry is what
 * makes a run: a folder without one is what a dsh that died while it set a run
 * up, or forgot one, left ({@link Registry.orphans}).
 *
 * The gateway knows no box as a run's, so a box made for one that no entry
 * names is noted here, by its id: from when the gateway gives it until an entry
 * names it, and from when its entry names another until it is removed. A box
 * noted that is no entry's is one to remove ({@link Registry.notedBoxes}).
 * @module @sleepymug/dsh-tau/runs/registry
 */

import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {join} from 'node:path';
import type {Outcome} from '@sleepymug/tau/api';
import type {BoxAsk, CallerId, PlacedFile} from '../harness.ts';
import {KeyedQueue} from '../util/queue.ts';
import {removeTree} from '../util/remove.ts';

/**
 * The ids the runs mint: `session-` and a UUID, the form dsh's sessions
 * take.
 */
const SESSION_ID =
  /^session-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** A run's folder, and the run's result in it. */
export interface SessionFiles {
  folder: string;
  result: string;
}

/** A run's entry: its box, what its run needs, and how far it went. */
export interface RunEntry {
  sessionId: string;
  /** The harness's service, whose run it is. */
  service: string;
  /** Who submitted the run, which, with its line, holds its `run/<id>`. */
  caller: CallerId;
  /**
   * Whose run it is: the client's user, the calling box's owner, or the
   * calling run's; whose runs it starts are, and whose a harness's own
   * things for it are, such as dsh-taf's TAFs.
   */
  user: string;
  /**
   * The session's box, the gateway's id of it, which a box set up again
   * changes.
   */
  box: string;
  /** The agent the run is of, as its submit named it, which names the run. */
  agent: string;
  /**
   * The dsh workspace the session is in, which the web UI lists it under: the
   * client's folder, through symlinks, a calling run's own, or the folder of
   * the runs of boxes that are no run's.
   */
  project: string;
  /** The session's first message. */
  prompt: string;
  /**
   * The id the prompt is sent under, so that sending it again is sending it
   * once.
   */
  promptRequestId: string;
  /** Whether the harness's init runs before the prompt. */
  init: boolean;
  /** Each file of the run, by name, with where the box has it. */
  files: {[name: string]: PlacedFile};
  /** The agent's working directory in the box. */
  cwd: string;
  /** What the box is made with, beside dsh-tau's own. */
  boxAsk: BoxAsk;
  /** The harness's own part of the run's plan, which only it reads. */
  harness: unknown;
  createdAt: string;
  /** When the session was given its prompt, which starts the run. */
  promptedAt?: string;
  /** When the run ended, its agent done, and how. */
  ended?: {at: string; result: Outcome};
  /** When the run's result was first given back. */
  finishedAt?: string;
  /**
   * When its caller released the run, which no caller reaches after; the
   * entry stays, the session unarchived, until the reaper archives the
   * session, and forgets it (../backend/reaper.ts).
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
   * When the box was last set up again from the plan, its box having gone,
   * which the agent is told of once (../preset/reset.ts).
   */
  resetAt?: string;
}

/** The sessions' entries, one JSON file each in a folder. */
export class Registry {
  /** Each session's writes, one after another. */
  private readonly writes = new KeyedQueue<string>();

  /** @param dir - the folder of the entries, made when the first is written. */
  constructor(private readonly dir: string) {}

  /** Note a box no entry names yet, or will name no more. */
  async noteBox(id: string): Promise<void> {
    await mkdir(this.notes(), {recursive: true, mode: 0o700});
    await writeFile(join(this.notes(), id), '', {mode: 0o600});
  }

  /** Drop the note of a box, which an entry names now, or which is removed. */
  async dropBoxNote(id: string): Promise<void> {
    await rm(join(this.notes(), id), {force: true});
  }

  /** The boxes noted, by their ids. */
  async notedBoxes(): Promise<string[]> {
    return await namesIn(this.notes());
  }

  /** The folder of the notes, an empty file for each box, named by its id. */
  private notes(): string {
    return join(this.dir, 'noted-boxes');
  }

  /** Write a session's entry, whole or not at all. */
  async put(entry: RunEntry): Promise<void> {
    await this.writes.run(entry.sessionId, () => this.write(entry));
  }

  private async write(entry: RunEntry): Promise<void> {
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
      | Partial<Omit<RunEntry, 'sessionId'>>
      | ((entry: RunEntry) => Partial<Omit<RunEntry, 'sessionId'>>),
  ): Promise<RunEntry> {
    return await this.writes.run(sessionId, async () => {
      const current = await this.get(sessionId);
      const changed = typeof change === 'function' ? change(current) : change;
      const entry = {...current, ...changed};
      await this.write(entry);
      return entry;
    });
  }

  /** A session's entry; a session without one fails. */
  async get(sessionId: string): Promise<RunEntry> {
    const entry = await this.find(sessionId);
    if (entry === undefined) {
      throw new Error(`dsh-tau: no run ${sessionId}`);
    }
    return entry;
  }

  /**
   * A session's entry, or undefined for a session without one, such as any dsh
   * session not a run's.
   */
  async find(sessionId: string): Promise<RunEntry | undefined> {
    if (!SESSION_ID.test(sessionId)) return undefined;
    try {
      return JSON.parse(
        await readFile(this.file(sessionId), 'utf8'),
      ) as RunEntry;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  /** The ids of the sessions with an entry. */
  async list(): Promise<string[]> {
    const names = await namesIn(this.dir);
    return entryIds(names).filter(id => SESSION_ID.test(id));
  }

  /** Every session's entry, oldest first. */
  async entries(): Promise<RunEntry[]> {
    const ids = await this.list();
    const entries = await Promise.all(ids.map(id => this.find(id)));
    return entries
      .filter(entry => entry !== undefined)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * The ids of the sessions with a folder and no entry, which a dsh that died
   * while it set them up, or forgot them, left.
   */
  async orphans(): Promise<string[]> {
    const names = await namesIn(this.dir);
    const entries = new Set(entryIds(names));
    return names.filter(name => SESSION_ID.test(name) && !entries.has(name));
  }

  /**
   * Forget a session, its entry, and then its folder; one without either is
   * forgotten already.
   */
  async delete(sessionId: string): Promise<void> {
    await this.writes.run(sessionId, async () => {
      await rm(this.file(sessionId), {force: true});
      await removeTree(this.files(sessionId).folder);
    });
  }

  /** The folder of a session's own, beside its entry, and what it keeps. */
  files(sessionId: string): SessionFiles {
    if (!SESSION_ID.test(sessionId)) {
      throw new Error(`dsh-tau: no run ${sessionId}`);
    }
    const folder = join(this.dir, sessionId);
    return {folder, result: join(folder, 'result.tar')};
  }

  /**
   * An entry's file, for an id of the form the runs mint, which is what
   * makes it a file name.
   */
  private file(sessionId: string): string {
    if (!SESSION_ID.test(sessionId)) {
      throw new Error(`dsh-tau: no run ${sessionId}`);
    }
    return join(this.dir, `${sessionId}.json`);
  }
}

/** What a folder holds, by name; nothing before it is made. */
async function namesIn(dir: string): Promise<string[]> {
  return await readdir(dir).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
}

/** What the entries' files among `names` are named for. */
function entryIds(names: string[]): string[] {
  return names
    .filter(name => name.endsWith('.json'))
    .map(name => name.slice(0, -'.json'.length));
}
