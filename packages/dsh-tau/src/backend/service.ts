/**
 * The runs' service (docs/dsh-tau/backend.md), which serves each harness's
 * runs, as tau's `Runs` has them
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md), each call
 * reaching it through ./backend.ts for its caller: it submits a run, for a
 * call its harness admits, with its box (../runs/runs.ts) and its dsh session,
 * in the run's project as its workspace, which it gives the prompt, once the
 * harness's init, if the run has one, asks for the agent; watches the run until
 * its agent is done, or its init did the run, has its box pack what it gave
 * back, and records how it ended; gives where it is, at once, and back its
 * result, once it ended, for the caller's adaptor to check and put at the
 * caller's paths, and its trace, its dsh session's events; and releases the
 * run, removing its box. It never learns a caller's paths, so it serves a
 * client of the gateway, a run's box and any other box alike, each reaching
 * the runs whose cap it holds, `run/<id>` of the harness's service, which the
 * gateway grants a run's submitter's line as the run is submitted, and which
 * goes as it is released; a run's end releases those it started whose
 * result it did not take, its release all it started, and a box's removal
 * all a box that is no run's started (./callers.ts). The service reaches
 * dsh's sessions only through {@link Sessions}.
 * @module @sleepymug/dsh-tau/backend/service
 */

import {Code, ConnectError} from '@connectrpc/connect';
import type {Outcome, Status, Trace} from '@sleepymug/tau/api';
import {type Admit, type Caller, type Harness, type Start} from '../harness.ts';
import type {Platform} from '../platform.ts';
import {
  type FleetPort,
  RUN_CAP,
  runCap,
  type RunLifecycle,
  type Started,
} from '../runs/ports.ts';
import type {RunEntry} from '../runs/registry.ts';
import {abortable} from '../util/abort.ts';
import {messageOf} from '../util/error.ts';
import {KeyedQueue} from '../util/queue.ts';
import {unreachable} from '../util/unreachable.ts';
import {CallerBoxes} from './callers.ts';

/**
 * The first pause between asking fleet's gateway for what a run gives back,
 * while it cannot be reached, which doubles each time, up to
 * {@link MOST_PAUSE_MS}.
 */
const FIRST_PAUSE_MS = 100;
const MOST_PAUSE_MS = 2_000;

/**
 * Where a run is: `running` until its agent is done, `ended` once it is,
 * with its result, and `finished` once its result was first given back.
 */
export type RunState = 'running' | 'ended' | 'finished';

/** A run, as {@link RunService.list} gives it. */
export interface RunStatus {
  /** The run's id, its session's. */
  sessionId: string;
  /** The run that started this one from its box, if one did. */
  parent?: string;
  /** The agent the run is of, which names the run. */
  agent: string;
  /** The dsh workspace's folder the session is in. */
  project: string;
  /** The session's first message. */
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
   * the agent preset and the title; one already made is kept as it is.
   */
  create(
    sessionId: string,
    project: string,
    preset: string,
    title: string,
  ): Promise<void>;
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
  /** A session's events, oldest first, as dsh logs them. */
  history(sessionId: string, signal: AbortSignal): Promise<unknown[]>;
}

/**
 * How long an ended run's session stays unarchived, from the run's end or
 * the last use of its box, whichever is later, by default.
 */
export const ARCHIVE_GRACE_MS: number = 20 * 60_000;

/** What the service is built on. */
export interface RunServiceDeps {
  runs: RunLifecycle;
  sessions: Sessions;
  /**
   * fleet's gateway, whose boxes that are no run's it follows, and which keeps
   * the runs' caps.
   */
  fleet: Pick<FleetPort, 'box' | 'createCap' | 'destroyCap'>;
  platform: Platform;
  /** The archive grace; {@link ARCHIVE_GRACE_MS} by default. */
  archiveGraceMs?: number;
}

/** The runs' service, which serves each harness's runs to its callers. */
export class RunService {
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
  /** The boxes that are no run's whose runs are released once they go. */
  private readonly callers: CallerBoxes;

  private readonly runs: RunLifecycle;
  private readonly sessions: Sessions;
  private readonly fleet: RunServiceDeps['fleet'];
  private readonly log: (message: string) => void;
  private readonly archiveGraceMs: number;
  private readonly platform: Platform;

  constructor({
    runs,
    sessions,
    fleet,
    platform,
    archiveGraceMs,
  }: RunServiceDeps) {
    this.archiveGraceMs = archiveGraceMs ?? ARCHIVE_GRACE_MS;
    this.runs = runs;
    this.sessions = sessions;
    this.fleet = fleet;
    this.platform = platform;
    this.log = platform.log;
    this.callers = new CallerBoxes({
      fleet,
      gone: box => this.releaseBox(box),
      log: platform.log,
    });
  }

  /**
   * Watch the runs the registry has that have not ended, as a service started
   * later does, and follow the boxes that are no run's whose runs are not
   * released.
   */
  async load(): Promise<void> {
    for (const entry of await this.runs.list()) {
      if (entry.ended === undefined) void this.watch(entry.sessionId);
      if (entry.caller.kind === 'box' && entry.releasedAt === undefined) {
        this.callers.follow(entry.caller.box);
      }
    }
  }

  /**
   * Submit a run of a harness's agent, for a call `admit` admits: set up its
   * box (../runs/runs.ts), which gives its submitter's line its cap, start
   * it, make the dsh session, and give it the prompt, unless its plan has an
   * init, which the watch runs first. A failure on the way undoes it all. Then
   * the run is watched until it ends.
   * @param caller - who submits it, whose run it is.
   */
  async submit(
    harness: Harness,
    caller: Caller,
    start: Start,
    admit: Admit<unknown>,
    signal: AbortSignal,
  ): Promise<Started> {
    const started = await this.runs.create(
      harness,
      start,
      caller,
      admit,
      signal,
    );
    const {sessionId} = started;
    if (caller.kind === 'box') this.callers.follow(caller.box);
    let project: string | undefined;
    let init = false;
    try {
      await this.serial(sessionId, async () => {
        const entry = await this.runs.entry(sessionId);
        project = entry.project;
        init = entry.init;
        await this.runs.start(sessionId);
        await this.sessions.create(
          sessionId,
          entry.project,
          harness.preset,
          entry.agent,
        );
        if (init) return;
        await this.sessions.prompt(
          sessionId,
          entry.promptRequestId,
          entry.prompt,
        );
        await this.runs.prompted(sessionId);
      });
    } catch (error) {
      await this.serial(sessionId, async () => {
        await this.sessions.archive(sessionId);
        await this.runs.remove(sessionId);
        await this.dropCap(runCap(harness.service.name, sessionId));
      }).catch((undoing: unknown) => {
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
    return statusOf((await this.reach(caller, sessionId)).ended?.result);
  }

  /**
   * Every run of `service`'s the caller reaches, oldest first, as the backend
   * lists them for whoever looks into them here.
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
   * Release a run the caller reaches, and the runs it started, first: no caller
   * reaches it after ({@link releaseRun}).
   */
  async release(caller: Caller, sessionId: string): Promise<void> {
    await this.reach(caller, sessionId);
    await this.releaseRun(sessionId);
  }

  /**
   * Release a run, and the runs it started, first. A run that ended keeps its
   * session, unarchived, and its box, for a person to look into, until the
   * reaper archives the session after its archive grace, and forgets the run
   * ({@link reap}). One that has not ended is stopped: its init, if it runs,
   * and its turn, as its session is archived; its box is removed, running or
   * not, and the run forgotten.
   */
  private async releaseRun(sessionId: string): Promise<void> {
    // As it is now: stopping its init ends it, as released.
    const {ended, caller} = await this.runs.entry(sessionId);
    this.inits.get(sessionId)?.abort();
    await this.releaseChildren(sessionId, () => true);
    await this.serial(sessionId, async () => {
      const entry = await this.runs.entry(sessionId);
      if (entry.releasedAt !== undefined) return;
      if (ended !== undefined) {
        await this.runs.released(sessionId);
        this.log(
          `released ${sessionId}, whose session the reaper archives after its archive grace`,
        );
      } else {
        await this.sessions.archive(sessionId);
        await this.runs.remove(sessionId);
        this.log(`released ${sessionId}, and removed its box ${entry.box}`);
      }
      // No caller reaches it now.
      await this.dropCap(runCap(entry.service, sessionId));
    });
    if (caller.kind === 'box') await this.letGo(caller.box);
  }

  /**
   * Destroy a run's cap, as the run is released or undone; a failure is
   * logged, since a cap left of a run released reaches it no more.
   */
  private async dropCap(cap: string): Promise<void> {
    await this.fleet.destroyCap(cap).catch((error: unknown) => {
      this.log(`could not destroy ${cap}: ${messageOf(error)}`);
    });
  }

  /**
   * Release every run a box that is no run's started, which is gone: nothing
   * of it can take their results.
   */
  private async releaseBox(box: string): Promise<void> {
    const started = (await this.runs.list()).filter(
      ({caller, releasedAt}) =>
        caller.kind === 'box' && caller.box === box && releasedAt === undefined,
    );
    for (const {sessionId} of started) {
      await this.releaseRun(sessionId).catch((error: unknown) => {
        this.log(
          `could not release ${sessionId}, which the box ${box}, now gone, started: ${messageOf(error)}`,
        );
      });
    }
    this.callers.unfollow(box);
  }

  /** Stop following a box that is no run's once none of its runs is left. */
  private async letGo(box: string): Promise<void> {
    const left = (await this.runs.list()).some(
      ({caller, releasedAt}) =>
        caller.kind === 'box' && caller.box === box && releasedAt === undefined,
    );
    if (!left) this.callers.unfollow(box);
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
      await this.serial(sessionId, async () => {
        const entry = await this.runs.entry(sessionId).catch(() => undefined);
        if (entry === undefined || !this.due(entry, now)) return;
        await this.runs.archivedOnce(sessionId);
        await this.sessions.archive(sessionId);
        if (entry.releasedAt === undefined) {
          this.log(`reaped ${sessionId}: archived its session`);
          return;
        }
        await this.runs.remove(sessionId);
        this.log(
          `reaped ${sessionId}: archived its session, removed its box ${entry.box}, and forgot the run`,
        );
      }).catch((error: unknown) => {
        this.log(`could not reap ${sessionId}: ${messageOf(error)}`);
      });
    }
  }

  /** Whether a run's session is due to be reaped at `now`. */
  private due(entry: RunEntry, now: Date): boolean {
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
   * A run's entry, if the caller reaches it. Another is as if it were not
   * there.
   */
  private async reach(caller: Caller, sessionId: string): Promise<RunEntry> {
    let entry: RunEntry;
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
    which: (entry: RunEntry) => boolean,
  ): Promise<void> {
    const children = (await this.runs.list()).filter(
      entry =>
        entry.caller.kind === 'run' &&
        entry.caller.run === parent &&
        entry.releasedAt === undefined &&
        which(entry),
    );
    for (const child of children) {
      await this.releaseRun(child.sessionId).catch((error: unknown) => {
        this.log(
          `could not release ${child.sessionId}, which ${parent} started: ${messageOf(error)}`,
        );
      });
    }
  }

  /**
   * Follow dsh's archived sessions: a run whose session is archived, or was
   * started, however indirectly, by a run whose session is, has its box
   * removed once the run ended, keeping its entry and result; one no longer
   * archived has a box again on its next use, set up from its plan
   * (../runs/runs.ts).
   * @param archived - every archived session, as dsh has them now.
   */
  async followArchive(archived: ReadonlySet<string>): Promise<void> {
    this.archivedSessions = archived;
    if (this.closing.signal.aborted) return;
    const entries = new Map(
      (await this.runs.list()).map(entry => [entry.sessionId, entry]),
    );
    const under = (
      entry: RunEntry | undefined,
      seen = new Set<string>(),
    ): boolean => {
      if (entry === undefined || seen.has(entry.sessionId)) return false;
      if (archived.has(entry.sessionId)) return true;
      seen.add(entry.sessionId);
      if (entry.caller.kind !== 'run') return false;
      return (
        archived.has(entry.caller.run) ||
        under(entries.get(entry.caller.run), seen)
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
              this.runs.isRun(sessionId)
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
    this.callers.close();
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
        if (!this.closing.signal.aborted && this.runs.isRun(sessionId)) {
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
        failure: hasInit
          ? "dsh stopped during the run's init"
          : 'dsh stopped before the run got its prompt',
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
    await this.reaching(sessionId, async () => {
      // Released meanwhile, or ended already, as by a watch before a restart.
      if (
        !this.runs.isRun(sessionId) ||
        (await this.runs.entry(sessionId)).ended !== undefined
      ) {
        return;
      }
      result = await this.runs.pack(sessionId, result, this.closing.signal);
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
   * Record a run's end, in one of its operations, as `end` does, which throws
   * while fleet's gateway, which has the run's box, cannot be reached: then
   * again, pausing between, longer each time, until it is back, the run
   * running meanwhile, and free to be released.
   */
  private async reaching(
    sessionId: string,
    end: () => Promise<void>,
  ): Promise<void> {
    for (
      let pause = FIRST_PAUSE_MS;
      ;
      pause = Math.min(pause * 2, MOST_PAUSE_MS)
    ) {
      try {
        await this.serial(sessionId, end);
        return;
      } catch (error) {
        if (this.closing.signal.aborted || !unreachable(error)) throw error;
        if (pause === FIRST_PAUSE_MS) {
          this.log(
            `${sessionId} is done, and ends once fleet's gateway, which cannot be reached, is back: ${messageOf(error)}`,
          );
        }
      }
      await abortable(
        new Promise<void>(resolve => {
          this.platform.after(pause, resolve);
        }),
        this.closing.signal,
      );
    }
  }

  /**
   * Run a run's init, its harness's, in its box, and then, unless it did the
   * run, give the session the prompt it says. A service that closes meanwhile
   * throws, and leaves the run unprompted.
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
      let step;
      try {
        step = await this.runInit(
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
              failure: `could not run its init: ${messageOf(error)}`,
            };
      }
      this.closing.signal.throwIfAborted();
      if (cancel.signal.aborted) return cancelled;
      if (step.next === 'done') return {ok: true, text: step.text};
      const {prompt} = step;
      return await this.serial(sessionId, async () => {
        // Released once init ended, before this.
        if (cancel.signal.aborted) return cancelled;
        const entry = await this.runs.entry(sessionId);
        await this.sessions.prompt(sessionId, entry.promptRequestId, prompt);
        await this.runs.prompted(sessionId);
        return undefined;
      });
    } finally {
      this.inits.delete(sessionId);
    }
  }

  /** Run a run's init, its harness's, in its box, which it occupies. */
  private async runInit(sessionId: string, signal: AbortSignal) {
    const harness = this.runs.harnessOf(sessionId);
    if (harness?.init === undefined) {
      throw new Error(
        `the harness of ${(await this.runs.entry(sessionId)).service} is not served here now, or has no init`,
      );
    }
    const held = await this.runs.hold(sessionId, {
      kind: 'process',
      id: `init-${sessionId}`,
    });
    if (held === undefined) throw new Error(`dsh-tau: no run ${sessionId}`);
    try {
      signal.throwIfAborted();
      return await harness.init(
        await this.runs.planned(sessionId),
        held.box,
        signal,
      );
    } finally {
      held.release();
    }
  }

  private serial<T>(
    sessionId: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    return this.queue.run(sessionId, operation);
  }
}

/** A run the caller does not reach, as if it were not there. */
export function noRun(sessionId: string): ConnectError {
  return new ConnectError(`dsh-tau: no run ${sessionId}`, Code.NotFound);
}

/**
 * Where a run is, as tau's status has it, from how it ended, if it did: it
 * has one result, numbered 1.
 */
export function statusOf(result: Outcome | undefined): Status {
  if (result === undefined) return {state: 'running'};
  const {ok, failure} = result;
  return failure === undefined
    ? {state: 'ended', result: 1, ok}
    : {state: 'ended', result: 1, ok, failure};
}

/** A run, as {@link RunService.list} gives it, from its registry entry. */
function listed(entry: RunEntry): RunStatus {
  const state =
    entry.finishedAt !== undefined
      ? 'finished'
      : entry.ended !== undefined
        ? 'ended'
        : 'running';
  return {
    sessionId: entry.sessionId,
    ...(entry.caller.kind === 'run' ? {parent: entry.caller.run} : {}),
    agent: entry.agent,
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
 * Whether a caller reaches a run: holding its cap, of the service it calls, as
 * long as the run is not released.
 */
function visible(caller: Caller, entry: RunEntry): boolean {
  return (
    entry.releasedAt === undefined &&
    caller.caps.includes(`${RUN_CAP}/${entry.sessionId}`)
  );
}
