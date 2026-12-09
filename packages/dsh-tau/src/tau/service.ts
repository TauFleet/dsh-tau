/**
 * The tau backend (docs/dsh-tau/tau/index.md), the backend of tau's rpc adaptor
 * (https://github.com/TauFleet/tau/blob/main/docs/spec/rpc.md), which its calls
 * reach through ./backend.ts: it submits a run of a call, tau's archive of a
 * run, with its box (./runs.ts) and its dsh session, in the caller's folder as
 * its workspace, which it gives the prompt, once the tau's init, if it has one,
 * asks for the agent (./init.ts); watches the run until its agent is done, or
 * its init did the run, has its box pack what it gave back, and records how it
 * ended; gives where it is, at once, and back its result, once it ended, for
 * the caller's adaptor to check and put at the caller's paths, and its trace,
 * its dsh session's events; and releases the run, removing its box. It never
 * learns a caller's paths, so it serves the host, through the gateway, which
 * reaches every run, and a tau's session, from its box, which reaches only the
 * runs it started, alike; a run's end releases those it
 * started whose result it did not take, and its release all it started. The
 * service reaches dsh's sessions only through {@link Sessions}.
 * @module @sleepymug/dsh-tau/tau/service
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {Outcome, Status, Trace} from '@sleepymug/tau/core';
import type {RunBackend} from '@sleepymug/tau/rpc';
import type {Platform} from '../platform.ts';
import {abortable} from '../util/abort.ts';
import {messageOf} from '../util/error.ts';
import {KeyedQueue} from '../util/queue.ts';
import {fellBack, nextOf} from './init.ts';
import {backendFor, noRun} from './backend.ts';
import type {About, RunLifecycle, Started} from './ports.ts';
import {HOST, type Caller, type Entry} from './registry.ts';

/**
 * Where a run is: `running` until its agent is done, `ended` once it is,
 * with its result, and `finished` once its result was first given back.
 */
export type RunState = 'running' | 'ended' | 'finished';

/** A run, as {@link TauService.list} gives it. */
export interface RunStatus {
  /** The run's id, its session's. */
  sessionId: string;
  /**
   * The run that started this one from its box, if one did.
   */
  parent?: string;
  /** What names the run, as its caller gave it. */
  title: string;
  /** The caller's folder, the dsh workspace the session is in. */
  project: string;
  /** The tau's prompt, expanded with where the box has each file. */
  prompt: string;
  state: RunState;
  createdAt: string;
  /** When the run ended, once it did. */
  endedAt?: string;
  /** How it ended, once it did. */
  result?: Outcome;
}

/**
 * The format of a run's trace: its dsh session's events, oldest first, as dsh
 * logs them, which dsh, not tau, defines.
 */
export const TRACE_FORMAT = 'dsh-session-events';

/** What the service does with dsh's sessions (../dsh/sessions.ts). */
export interface Sessions {
  /**
   * Make a session with this id, in the dsh workspace of the folder, with
   * the title; one already made is kept as it is.
   */
  create(sessionId: string, project: string, title: string): Promise<void>;
  /** Give a session a prompt, once for each request id. */
  prompt(sessionId: string, requestId: string, text: string): Promise<void>;
  /** Archive a session, stopping its work; one never made is let be. */
  archive(sessionId: string): Promise<void>;
  /**
   * Wait until a session's agent is done with what it was given, if it is
   * at work here, and read how the session ended, as a run's result: it
   * succeeded if the agent finished its last turn, with the last text it
   * wrote, and why not otherwise.
   * @param signal - gives up the wait.
   */
  settled(sessionId: string, signal: AbortSignal): Promise<Outcome>;
  /**
   * Revoke new work and drain owned activity before packing; outside the run
   * queue.
   */
  seal?(sessionId: string): Promise<void>;
  /** A session's events, oldest first, as dsh logs them. */
  history(sessionId: string, signal: AbortSignal): Promise<unknown[]>;
}

/**
 * How long an ended run's session stays unarchived, from the run's end or
 * the last use of its box, whichever is later, by default.
 */
export const ARCHIVE_GRACE_MS: number = 20 * 60_000;

/** What the service is built on. */
export interface TauServiceDeps {
  runs: RunLifecycle;
  sessions: Sessions;
  platform: Platform;
  /** The archive grace; {@link ARCHIVE_GRACE_MS} by default. */
  archiveGraceMs?: number;
}

/** The tau backend, which serves the runs to tau's rpc adaptor. */
export class TauService {
  /**
   * Each session's operations, one after another, so that a run's start, end,
   * result and release keep their order.
   */
  private readonly queue = new KeyedQueue<string>();
  /** Each run watched until it ends, by its session. */
  private readonly watches = new Map<string, Promise<void>>();
  /**
   * What stops each run whose init runs, or whose prompt follows its init, by
   * its session.
   */
  private readonly inits = new Map<string, AbortController>();
  /** Aborts the watches as the service closes. */
  private readonly closing = new AbortController();
  /** dsh's archived sessions, as {@link followArchive} was last told. */
  private archivedSessions: ReadonlySet<string> = new Set();

  private readonly runs: RunLifecycle;
  private readonly sessions: Sessions;
  private readonly log: (message: string) => void;
  private readonly archiveGraceMs: number;

  constructor({runs, sessions, platform, archiveGraceMs}: TauServiceDeps) {
    this.archiveGraceMs = archiveGraceMs ?? ARCHIVE_GRACE_MS;
    this.runs = runs;
    this.sessions = sessions;
    this.log = platform.log;
  }

  /**
   * The backend, as tau's rpc adaptor reaches it, for `caller`, whom the way in
   * names (./backend.ts).
   */
  backendFor(caller: Caller): RunBackend {
    return backendFor(this, caller);
  }

  /**
   * Watch the runs the registry has that have not ended, as a service started
   * later does.
   */
  async load(): Promise<void> {
    for (const entry of await this.runs.list()) {
      if (entry.ended === undefined) void this.watch(entry.sessionId);
    }
  }

  /**
   * Submit a run of a call: set up its box (./runs.ts), start it, make the dsh
   * session, and give it the prompt, unless its tau has an init, which the
   * watch runs first. A failure on the way undoes it all. Then the run is
   * watched until it ends.
   * @param caller - who submits it: the host, through the gateway, or a tau's
   *     session, from its box.
   * @param call - tau's archive of the call, which carries the tau.
   */
  async submit(
    caller: Caller,
    about: About,
    call: AsyncIterable<Uint8Array>,
  ): Promise<Started> {
    const started = await this.runs.create(call, about, caller);
    const {sessionId} = started;
    let project: string | undefined;
    let init = false;
    try {
      await this.serial(sessionId, async () => {
        const entry = await this.runs.entry(sessionId);
        project = entry.project;
        init = entry.init !== undefined;
        await this.runs.start(sessionId);
        await this.sessions.create(sessionId, entry.project, entry.title);
        if (init) return;
        await this.sessions.prompt(
          sessionId,
          entry.promptRequestId,
          entry.prompt,
        );
        await this.runs.prompted(sessionId);
      });
    } catch (error) {
      this.log(`could not start ${sessionId}: ${messageOf(error)}`);
      await (async () => {
        await this.sessions.archive(sessionId);
        await this.serial(sessionId, () => this.runs.remove(sessionId));
      })().catch((undoing: unknown) => {
        this.log(
          `could not undo the start of ${sessionId}: ${messageOf(undoing)}`,
        );
      });
      throw error;
    }
    this.log(
      `started ${sessionId} in ${String(project)}, ${init ? 'to run its init' : 'and gave it its prompt'}`,
    );
    void this.watch(sessionId, init);
    return started;
  }

  /**
   * Where a run is, at once, as tau's status has it: running until it
   * ended, then ended, with its one result, numbered 1, and how it ended.
   */
  async status(caller: Caller, sessionId: string): Promise<Status> {
    const {ended} = await this.reach(caller, sessionId);
    if (ended === undefined) return {state: 'running'};
    const {ok, failure} = ended.result;
    return failure === undefined
      ? {state: 'ended', result: 1, ok}
      : {state: 'ended', result: 1, ok, failure};
  }

  /**
   * Every run the caller reaches, oldest first, as the backend lists them for
   * whoever looks into them here.
   */
  async list(caller: Caller): Promise<RunStatus[]> {
    return (await this.runs.list())
      .filter(entry => visible(caller, entry))
      .map(listed);
  }

  /**
   * A run's result, at once: its number, 1, a run having one, and its
   * archive, how it ended, and what it gave back for its `out` and `replace`
   * files, the same each time. A run that has not ended has none yet.
   */
  async result(
    caller: Caller,
    sessionId: string,
  ): Promise<{result: number; archive: AsyncIterable<Uint8Array>}> {
    await this.reach(caller, sessionId);
    return await this.serial(sessionId, async () => {
      const {ended, finishedAt} = await this.runs.entry(sessionId);
      if (ended === undefined) {
        throw new ConnectError(
          `dsh-tau: ${sessionId} has no result yet: it is running`,
          Code.FailedPrecondition,
        );
      }
      const archive = await this.runs.result(sessionId);
      if (finishedAt === undefined) await this.runs.finished(sessionId);
      return {result: 1, archive};
    });
  }

  /**
   * Wait until a run ends, its result kept.
   * @param signal - gives up the wait; the run goes on.
   */
  async untilEnded(
    caller: Caller,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<void> {
    if ((await this.reach(caller, sessionId)).ended === undefined) {
      await abortable(this.watch(sessionId), signal);
    }
  }

  /**
   * A run's trace: its session's events, oldest first, as dsh logs them,
   * whether the run ended or not.
   */
  async trace(
    caller: Caller,
    sessionId: string,
    signal: AbortSignal,
  ): Promise<Trace> {
    await this.reach(caller, sessionId);
    return {
      format: TRACE_FORMAT,
      events: (await this.sessions.history(
        sessionId,
        signal,
      )) as Trace['events'],
    };
  }

  /**
   * Release a run, and the runs it started, first: no caller reaches it
   * after. A run that ended keeps its session, unarchived, and its box, for
   * a person to look into, until the reaper archives the session after its
   * archive grace, and forgets the run ({@link reap}). One that has not ended
   * is stopped: its init, if it runs, and its turn, as its session is
   * archived; its box is removed, running or not, and the run forgotten.
   */
  async release(caller: Caller, sessionId: string): Promise<void> {
    // As it is now: stopping its init ends it, as released.
    const {ended} = await this.reach(caller, sessionId);
    this.inits.get(sessionId)?.abort();
    await this.releaseChildren(sessionId, () => true);
    if (ended === undefined) await this.sessions.archive(sessionId);
    await this.serial(sessionId, async () => {
      const entry = await this.runs.entry(sessionId);
      if (ended !== undefined) {
        await this.runs.released(sessionId);
        this.log(
          `released ${sessionId}, whose session the reaper archives after its archive grace`,
        );
        return;
      }
      await this.runs.remove(sessionId);
      this.log(`released ${sessionId}, and removed its box ${entry.box}`);
    });
  }

  /**
   * Reap the sessions of the runs due: archive the session of each run that
   * ended, whose box nothing occupies, which was never archived, by a person
   * or the reaper, and whose archive grace has passed since the run ended,
   * or its box was last used, whichever is later. Archiving it removes its
   * box (see {@link followArchive}); a run its caller released is forgotten
   * too, and one not yet released keeps its entry and result.
   * @param now - the reaper's time.
   */
  async reap(now: Date): Promise<void> {
    if (this.closing.signal.aborted) return;
    for (const {sessionId} of await this.runs.list()) {
      await (async () => {
        const entry = await this.serial(sessionId, async () => {
          const candidate = await this.runs
            .entry(sessionId)
            .catch(() => undefined);
          return candidate !== undefined && this.due(candidate, now)
            ? candidate
            : undefined;
        });
        if (entry === undefined) return;
        await this.sessions.archive(sessionId);
        await this.serial(sessionId, async () => {
          if (!this.runs.isTau(sessionId)) return;
          await this.runs.archivedOnce(sessionId);
          const current = await this.runs.entry(sessionId);
          if (current.releasedAt === undefined) {
            this.log(`reaped ${sessionId}: archived its session`);
            return;
          }
          await this.runs.remove(sessionId);
          this.log(
            `reaped ${sessionId}: archived its session, removed its box ${entry.box}, and forgot the run`,
          );
        });
      })().catch((error: unknown) => {
        this.log(`could not reap ${sessionId}: ${messageOf(error)}`);
      });
    }
  }

  /** Whether a run's session is due to be reaped at `now`. */
  private due(entry: Entry, now: Date): boolean {
    if (entry.ended === undefined || entry.archivedAt !== undefined) {
      return false;
    }
    if (
      this.archivedSessions.has(entry.sessionId) ||
      this.runs.isOccupied(entry.sessionId)
    ) {
      return false;
    }
    const since = Math.max(
      Date.parse(entry.ended.at),
      entry.usedAt === undefined ? 0 : Date.parse(entry.usedAt),
    );
    return now.getTime() - since >= this.archiveGraceMs;
  }

  /**
   * A run's entry, if the caller reaches it: the host reaches every run, a
   * tau's session the runs it started. Another is as if it were not there.
   */
  private async reach(caller: Caller, sessionId: string): Promise<Entry> {
    let entry: Entry;
    try {
      entry = await this.runs.entry(sessionId);
    } catch {
      throw noRun(sessionId);
    }
    if (!visible(caller, entry)) throw noRun(sessionId);
    return entry;
  }

  /** Release the runs a run started that `which` picks, and theirs. */
  private async releaseChildren(
    parent: string,
    which: (entry: Entry) => boolean,
  ): Promise<void> {
    const children = (await this.runs.list()).filter(
      entry =>
        entry.caller?.kind === 'session' &&
        entry.caller.sessionId === parent &&
        entry.releasedAt === undefined &&
        which(entry),
    );
    for (const child of children) {
      await this.release(HOST, child.sessionId).catch((error: unknown) => {
        this.log(
          `could not release ${child.sessionId}, which ${parent} started: ${messageOf(error)}`,
        );
      });
    }
  }

  /**
   * Follow dsh's archived sessions: a run whose session is archived, or was
   * started, however indirectly, by one that is, has its box removed once
   * the run ended, keeping its entry and result; one no longer archived has
   * a box again on its next use, set up from its call (./runs.ts).
   * @param archived - every archived session, as dsh has them now.
   */
  async followArchive(archived: ReadonlySet<string>): Promise<void> {
    this.archivedSessions = archived;
    if (this.closing.signal.aborted) return;
    const entries = new Map(
      (await this.runs.list()).map(entry => [entry.sessionId, entry]),
    );
    const under = (
      entry: Entry | undefined,
      seen = new Set<string>(),
    ): boolean => {
      if (entry === undefined || seen.has(entry.sessionId)) return false;
      if (archived.has(entry.sessionId)) return true;
      seen.add(entry.sessionId);
      if (entry.caller?.kind !== 'session') return false;
      return (
        archived.has(entry.caller.sessionId) ||
        under(entries.get(entry.caller.sessionId), seen)
      );
    };
    await Promise.all(
      [...entries.values()].map(async entry => {
        const {sessionId} = entry;
        if (!under(entry)) {
          this.runs.unarchive(sessionId);
          return;
        }
        try {
          if (archived.has(sessionId) && entry.archivedAt === undefined) {
            // Archived once, by a person or the reaper: reaped no more.
            await this.runs.archivedOnce(sessionId);
          }
          if (this.runs.isArchived(sessionId)) return;
          // Its box packs its result as it ends.
          if (entry.ended === undefined) await this.watch(sessionId);
          await this.serial(sessionId, async () => {
            if (
              this.archivedSessions === archived &&
              this.runs.isTau(sessionId)
            ) {
              await this.runs.archive(sessionId);
            }
          });
        } catch (error) {
          this.log(
            `could not remove the box of ${sessionId}, which is archived: ${messageOf(error)}`,
          );
        }
      }),
    );
  }

  /** Stop watching the runs; a service started later watches them again. */
  async close(): Promise<void> {
    this.closing.abort();
    await Promise.all(this.watches.values());
  }

  /**
   * Watch a run until it ends, once however many ask: run its init, if
   * asked, record how it ended, and stop its box. It settles once the run's
   * end is recorded, or the run is gone, or the service closes.
   * @param init - whether to run the init of the run its start just set up.
   */
  private watch(sessionId: string, init = false): Promise<void> {
    const known = this.watches.get(sessionId);
    if (known !== undefined) return known;
    const watching = this.untilEnd(sessionId, init)
      .catch((error: unknown) => {
        if (!this.closing.signal.aborted && this.runs.isTau(sessionId)) {
          this.log(
            `could not record how ${sessionId} ended: ${messageOf(error)}`,
          );
        }
      })
      .finally(() => {
        if (this.watches.get(sessionId) === watching) {
          this.watches.delete(sessionId);
        }
      });
    this.watches.set(sessionId, watching);
    return watching;
  }

  private async untilEnd(sessionId: string, init: boolean): Promise<void> {
    // After the start's own operations, so a start under way has given the
    // prompt.
    const {promptedAt, init: hasInit} = await this.serial(sessionId, () =>
      this.runs.entry(sessionId),
    );
    const prompted = promptedAt !== undefined;
    // A run its start just set up runs its init first, which ends the run
    // without its agent, or prompts it.
    const initialized =
      !prompted && init ? await this.initialize(sessionId) : undefined;
    let result: Outcome;
    if (initialized !== undefined) {
      result = initialized;
    } else if (!prompted && !init) {
      // Cut short by a dsh that stopped, its init is not run again.
      result = {
        ok: false,
        text: '',
        failure:
          hasInit === undefined
            ? 'dsh stopped before the run got its prompt'
            : "dsh stopped during the run's init",
      };
    } else {
      try {
        result = await this.sessions.settled(sessionId, this.closing.signal);
      } catch (error) {
        if (this.closing.signal.aborted) throw error;
        result = {
          ok: false,
          text: '',
          failure: `could not read how the run ended: ${messageOf(error)}`,
        };
      }
    }
    // Native descendant teardown may run lifecycle callbacks: never await it
    // while holding this run's serial queue.
    if (this.runs.isTau(sessionId)) {
      try {
        await this.sessions.seal?.(sessionId);
      } catch (error) {
        result = {
          ok: false,
          text: result.text,
          failure: `could not seal the run before delivery: ${messageOf(error)}`,
        };
      }
    }
    await this.serial(sessionId, async () => {
      // Released meanwhile, or ended already, as by a watch before a restart.
      if (
        !this.runs.isTau(sessionId) ||
        (await this.runs.entry(sessionId)).ended !== undefined
      ) {
        return;
      }
      result = await this.runs.pack(sessionId, result);
      await this.runs.ended(sessionId, result);
      this.log(
        `${sessionId} ended${result.ok ? '' : `, failing: ${String(result.failure)}`}`,
      );
      // At once, unless something still uses the box: then once nothing does.
      await this.runs.runEnded(sessionId);
    });
    // What it started and did not take the result of cannot give back anything
    // now: its box is its caller's.
    await this.releaseChildren(
      sessionId,
      entry => entry.finishedAt === undefined,
    );
  }

  /**
   * Run a run's init (./init.ts), and then, unless it did the run, give the
   * session its prompt, telling the agent, after it, when init failed. A
   * service that closes meanwhile throws, and leaves the run unprompted.
   * @returns how the run ended without its agent: init did the run, could not
   *     run, or the run was released; undefined once the agent has its prompt.
   */
  private async initialize(sessionId: string): Promise<Outcome | undefined> {
    const cancel = new AbortController();
    this.inits.set(sessionId, cancel);
    const cancelled: Outcome = {
      ok: false,
      text: '',
      failure: 'the run was released while its init ran',
    };
    try {
      let end;
      try {
        end = await this.runs.init(
          sessionId,
          AbortSignal.any([cancel.signal, this.closing.signal]),
        );
      } catch (error) {
        if (this.closing.signal.aborted) throw error;
        return cancel.signal.aborted
          ? cancelled
          : {
              ok: false,
              text: '',
              failure: `could not run the tau's init: ${messageOf(error)}`,
            };
      }
      this.closing.signal.throwIfAborted();
      const next = nextOf(end);
      this.log(
        `the init of ${sessionId} ${end.code === null ? `was killed by ${String(end.signal)}` : `exited with ${end.code}`}: ${next}`,
      );
      if (cancel.signal.aborted) return cancelled;
      if (next === 'skip') return {ok: true, text: end.stdout};
      return await this.serial(sessionId, async () => {
        // Released once init ended, before this.
        if (cancel.signal.aborted) return cancelled;
        const entry = await this.runs.entry(sessionId);
        const prompt =
          next === 'run' || entry.init === undefined
            ? entry.prompt
            : fellBack(entry.prompt, entry.init.command, end);
        await this.sessions.prompt(sessionId, entry.promptRequestId, prompt);
        await this.runs.prompted(sessionId);
        return undefined;
      });
    } finally {
      this.inits.delete(sessionId);
    }
  }

  private serial<T>(
    sessionId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    return this.queue.run(sessionId, operation);
  }
}

/** A run, as {@link TauService.list} gives it, from its registry entry. */
function listed(entry: Entry): RunStatus {
  const state =
    entry.finishedAt !== undefined
      ? 'finished'
      : entry.ended !== undefined
        ? 'ended'
        : 'running';
  return {
    sessionId: entry.sessionId,
    ...(entry.caller?.kind === 'session'
      ? {parent: entry.caller.sessionId}
      : {}),
    title: entry.title,
    project: entry.project,
    prompt: entry.prompt,
    state,
    createdAt: entry.createdAt,
    ...(entry.ended === undefined
      ? {}
      : {endedAt: entry.ended.at, result: entry.ended.result}),
  };
}

/**
 * Whether a caller reaches a run: the host every run, a session those it
 * started.
 */
/**
 * Whether a caller reaches a run, which it does as long as the run is not
 * released.
 */
function visible(caller: Caller, entry: Entry): boolean {
  return entry.releasedAt === undefined && reaches(caller, entry);
}

function reaches(caller: Caller, entry: Entry): boolean {
  return (
    caller.kind === 'host' ||
    (entry.caller?.kind === 'session' &&
      entry.caller.sessionId === caller.sessionId)
  );
}
