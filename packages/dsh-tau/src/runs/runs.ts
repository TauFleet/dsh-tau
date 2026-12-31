/**
 * The runs of the harnesses' agents, and their boxes
 * (docs/dsh-tau/runs.md): a run's call is admitted by its harness into the
 * run's plan, which the harness keeps what it needs of in the run's folder; a
 * box is made for it by fleet's gateway, for the box its caller calls from,
 * holding the caps that box's boxes are granted, and the harness's services'
 * `call`, which the harness lays out from the plan; the run is registered
 * (./registry.ts), its submitter's line granted its cap; and its box is kept
 * (./session-box.ts), started, stopped, removed and set up again from the plan.
 * Once the run ended, what its agent left is got back from its box, and packed
 * as its result (./result.ts), which is kept, checked. It never learns a
 * caller's paths: the caller's adaptor packs the call, and puts the result at
 * them. It uses nothing of dsh's, so both the box world (../world/), which
 * serves a run's session from its box, through {@link RunBoxes}, and the
 * backend (../backend/service.ts), which makes the session, through
 * {@link RunLifecycle}, build on it.
 * @module @sleepymug/dsh-tau/runs/runs
 */

import {mkdir, open, realpath} from 'node:fs/promises';
import {join, posix} from 'node:path';
import {Code, ConnectError} from '@connectrpc/connect';
import {Reason, reasonOf} from '@sleepymug/fleet';
import type {Outcome} from '@sleepymug/tau/api';
import {
  type Admission,
  type Admit,
  type Caller,
  type CallerId,
  type CollectBox,
  type FurnishBox,
  type Harness,
  type Outputs,
  type PlannedRun,
  type RunBox,
  type RunFolder,
  type Start,
  idOf,
} from '../harness.ts';
import type {Platform} from '../platform.ts';
import {messageOf} from '../util/error.ts';
import {
  type BoxSpec,
  type FleetBoxPort,
  type FleetPort,
  type Held,
  holderOf,
  type Occupant,
  runCap,
  type RunBoxes,
  type RunLifecycle,
  type Started,
} from './ports.ts';
import type {Registry, RunEntry} from './registry.ts';
import {mountsOf, needEmptyOuts} from './mounts.ts';
import {packIn} from './result.ts';
import {removed, SessionBox} from './session-box.ts';
import {removeTree} from '../util/remove.ts';
import {onceReached} from '../util/unreachable.ts';

/**
 * How long a run's box, started, runs while nothing occupies it, unless the
 * runs are told otherwise.
 */
const IDLE_STOP_MS = 60_000;

/** A call that never ends: what is done for no one in particular. */
const UNCANCELLED = new AbortController().signal;

/** What the runs are built on. */
export interface RunsDeps {
  registry: Registry;
  /** fleet's gateway, which keeps the boxes. */
  fleet: FleetPort;
  platform: Platform;
  /** The id of this dsh home's services (../service-id.ts). */
  serviceId: string;
  /** The folder the runs of boxes that are no run's are in, a dsh workspace. */
  boxesProject: string;
  /**
   * How long a box, started, runs while nothing occupies it before it is
   * stopped; a minute without it.
   */
  idleStopMs?: number;
}

/** A run's session, as the runs know it at once. */
interface Run {
  service: string;
  user: string;
  /** The dsh workspace the session is in. */
  project: string;
  /** The agent's working directory in the box. */
  cwd: string;
  box: SessionBox;
}

/** The runs and their boxes, by their sessions. */
export class Runs implements RunBoxes, RunLifecycle {
  readonly serviceId: string;
  /**
   * The sessions with a registry entry, as {@link load} found them and as
   * they were made and removed since.
   */
  private readonly runs = new Map<string, Run>();
  /**
   * The run each member is in, by the member's session: a session a run's
   * session started, as dsh's subagents, or a member did, which works in the
   * run's box.
   */
  private readonly members = new Map<string, string>();
  /** The run of each box, by the box's id. */
  private readonly boxes = new Map<string, string>();
  /** The harnesses served now, by their services. */
  private readonly harnesses = new Map<string, Harness>();
  private readonly registry: Registry;
  private readonly fleet: FleetPort;
  private readonly platform: Platform;
  private readonly idleStopMs: number;
  private readonly boxesProject: string;

  constructor({
    registry,
    fleet,
    platform,
    serviceId,
    idleStopMs,
    boxesProject,
  }: RunsDeps) {
    this.serviceId = serviceId;
    this.registry = registry;
    this.fleet = fleet;
    this.platform = platform;
    this.idleStopMs = idleStopMs ?? IDLE_STOP_MS;
    this.boxesProject = boxesProject;
  }

  /**
   * Find the sessions the registry has, before anyone asks which sessions
   * are a run's, and follow their boxes, so that one left running, as by a
   * dsh before this one, is stopped once it is idle, at once if its run
   * ended; then sweep what such a dsh left half done.
   */
  async load(): Promise<void> {
    for (const sessionId of await this.registry.list()) {
      const {service, user, project, cwd, box, ended} =
        await this.registry.get(sessionId);
      const kept = this.sessionBox(sessionId, box);
      if (ended !== undefined) void kept.runEnded();
      this.runs.set(sessionId, {service, user, project, cwd, box: kept});
    }
    await this.sweep();
  }

  /**
   * Remove what the dsh before left, as the runs load, before any run is set
   * up. A box noted (./registry.ts) that no entry names was made as that dsh
   * died, for a session it was setting up, or to set a session's box up again;
   * or it is gone, its session's set up again in another. A folder without an
   * entry is of a session it was setting up, or forgetting, as it died.
   */
  private async sweep(): Promise<void> {
    for (const box of await this.registry.notedBoxes()) {
      if (this.boxes.has(box)) {
        await this.registry.dropBoxNote(box);
      } else {
        await this.discard(box);
      }
    }
    for (const sessionId of await this.registry.orphans()) {
      await this.registry.delete(sessionId);
    }
  }

  /**
   * Remove a box that is no run's, and then its note. One that
   * cannot be removed now keeps its note, by which it is removed as the runs
   * next load.
   */
  private async discard(box: string): Promise<void> {
    try {
      const wasThere = await removed(this.fleet.box(box));
      await this.registry.dropBoxNote(box);
      if (wasThere) {
        this.platform.log(`removed the box ${box}, which is no run's`);
      }
    } catch (error) {
      this.platform.log(
        `could not remove the box ${box}, which is no run's: ${messageOf(error)}`,
      );
    }
  }

  attach(harness: Harness): () => void {
    const {name} = harness.service;
    this.harnesses.set(name, harness);
    return () => {
      if (this.harnesses.get(name) === harness) this.harnesses.delete(name);
    };
  }

  harnessOf(sessionId: string): Harness | undefined {
    const run = this.of(sessionId);
    return run === undefined ? undefined : this.harnesses.get(run.service);
  }

  runOf(sessionId: string): string | undefined {
    return this.runs.has(sessionId) ? sessionId : this.members.get(sessionId);
  }

  join(sessionId: string, parentId: string): string | undefined {
    const run = this.runOf(parentId);
    if (run !== undefined && !this.runs.has(sessionId)) {
      this.members.set(sessionId, run);
    }
    return run;
  }

  /**
   * Set up a box for a run of a harness's agent. First its call is admitted
   * by `admit`, which keeps what the harness needs in the run's folder. Then
   * the box is made by the gateway, as the plan asks, for the box the caller
   * calls from, and furnished by the harness; the caller's line is granted the
   * run's cap, `run/<id>` of the harness's service; and the session is
   * registered. The box then stops once it
   * is idle, unless the run's start uses it first. A failure removes the box
   * and the run's folder.
   * @param caller - who submits it, whose run it is.
   */
  async create(
    harness: Harness,
    start: Start,
    caller: Caller,
    admit: Admit<unknown>,
    signal: AbortSignal,
  ): Promise<Started> {
    const sessionId = `session-${this.platform.newId()}`;
    const {project, user} = await this.callerFor(caller, start);
    const folder = this.folder(sessionId);
    await mkdir(folder.dir, {recursive: true, mode: 0o700});
    try {
      const {run, harness: kept} = await admitted(admit, folder, signal);
      const entry: RunEntry = {
        sessionId,
        service: harness.service.name,
        caller: idOf(caller),
        user,
        box: '',
        agent: start.agent,
        project,
        prompt: run.prompt,
        promptRequestId: this.platform.newId(),
        init: run.init,
        files: {...run.files},
        cwd: run.cwd,
        boxAsk: run.box,
        harness: kept,
        createdAt: this.platform.now().toISOString(),
      };
      return await this.setUp(harness, entry, signal);
    } catch (error) {
      await removeTree(folder.dir);
      throw error;
    }
  }

  private async setUp(
    harness: Harness,
    planned: RunEntry,
    signal: AbortSignal,
  ): Promise<Started> {
    const {sessionId, caller} = planned;
    const maker = caller.kind === 'client' ? undefined : caller.box;
    const id = await this.makeBox(harness, planned, maker);
    const entry = {...planned, box: id};
    const box = this.fleet.box(id);
    const cap = runCap(entry.service, sessionId);
    try {
      await this.registry.noteBox(id);
      await box.start();
      await needEmptyOuts(entry.files, box, signal);
      await harness.furnish(this.plannedOf(entry), furnishing(box), signal);
      // Its submitter's line reaches it from now on.
      await this.fleet.createCap(cap, holderOf(entry.caller));
      await this.registry.put(entry);
    } catch (error) {
      await this.discard(id);
      await this.fleet.destroyCap(cap).catch(() => {});
      throw error;
    }
    this.runs.set(sessionId, {
      service: entry.service,
      user: entry.user,
      project: entry.project,
      cwd: entry.cwd,
      box: this.sessionBox(sessionId, id),
    });
    await this.registry.dropBoxNote(id);
    this.platform.log(
      `created ${sessionId} of ${entry.service} in ${id}, with the prompt:\n${entry.prompt.trimEnd()}`,
    );
    return {sessionId, box: id, prompt: entry.prompt};
  }

  /**
   * Make a run's box with the gateway, for `maker`, the box its submitter
   * calls from, so that it holds no more than that box, holding what every
   * box made for its maker holds, and the caps the harness and the plan ask
   * for, such as the gateway's `fleet:call`, and mounting what the run's files
   * given as references name (./mounts.ts); and give its id. A plan that asks
   * for an image the gateway has not admitted, or a volume its maker does not
   * hold, cannot run here.
   */
  private async makeBox(
    harness: Harness,
    entry: RunEntry,
    maker: string | undefined,
  ): Promise<string> {
    const {image, env, grant = []} = entry.boxAsk;
    const grants = new Set([...(harness.grant ?? []), ...grant]);
    const spec: BoxSpec = {
      env: {...env},
      grant: [...grants],
      mounts: mountsOf(entry.files),
    };
    if (maker !== undefined) spec.maker = maker;
    if (image !== undefined) spec.image = image;
    try {
      return await this.fleet.create(spec);
    } catch (error) {
      throw unmade(error, image);
    }
  }

  /**
   * Set a session's box up again from the run's plan, in a box made anew, its
   * old one gone, which its harness furnishes as it did when the run began;
   * what the agent did in the box before is gone. It is made for the box its
   * submitter calls from now, a calling run's box as that is now, and its line
   * is granted the caps of the runs its run started, and theirs, as its old
   * box's line held them. The entry records the new box, and when, so the
   * agent is told once (../preset/reset.ts).
   * @returns the new box's id.
   */
  private async rebuild(sessionId: string): Promise<string> {
    const entry = await this.registry.get(sessionId);
    let id: string | undefined;
    try {
      const harness = this.harnesses.get(entry.service);
      if (harness === undefined) {
        throw new Error(
          `the harness that serves ${entry.service} is not served here now`,
        );
      }
      id = await this.makeBox(harness, entry, this.makerNow(entry.caller));
      await this.registry.noteBox(id);
      for (const started of await this.startedBy(sessionId)) {
        await this.fleet.createCap(runCap(started.service, started.sessionId), {
          box: id,
        });
      }
      const box = this.fleet.box(id);
      await box.start();
      await harness.furnish(
        this.plannedOf({...entry, box: id}),
        furnishing(box),
        UNCANCELLED,
      );
      // The gateway may know the old box still, its container gone. Removing it
      // would remove the boxes made for it, which runs may be using, so it is
      // left to the next sweep.
      await this.registry.noteBox(entry.box);
      await this.registry.update(sessionId, {
        box: id,
        resetAt: this.platform.now().toISOString(),
      });
      await this.registry.dropBoxNote(id);
      this.platform.log(
        `set up the box of ${sessionId} again, from its plan, in ${id}, its box ${entry.box} gone`,
      );
      return id;
    } catch (error) {
      if (id !== undefined) await this.discard(id);
      throw new Error(
        `dsh-tau: could not set up the box of ${sessionId} again: ${messageOf(error)}`,
        {cause: error},
      );
    }
  }

  /**
   * The box a run's box is set up again for: the one its submitter calls from
   * now, a calling run's as that is now; none for a client.
   */
  private makerNow(caller: CallerId): string | undefined {
    if (caller.kind === 'client') return undefined;
    if (caller.kind === 'box') return caller.box;
    const calling = this.runs.get(caller.run);
    if (calling === undefined) {
      throw new Error(
        `the run ${caller.run}, which started it, is not here now, whose box it is made for`,
      );
    }
    return calling.box.box;
  }

  /** The runs not released that `sessionId` started, and theirs, on down. */
  private async startedBy(sessionId: string): Promise<RunEntry[]> {
    const entries = await this.registry.entries();
    const found: RunEntry[] = [];
    const visit = (parent: string): void => {
      for (const entry of entries) {
        if (
          entry.caller.kind === 'run' &&
          entry.caller.run === parent &&
          entry.releasedAt === undefined &&
          !found.includes(entry)
        ) {
          found.push(entry);
          visit(entry.sessionId);
        }
      }
    };
    visit(sessionId);
    return found;
  }

  /**
   * The project a caller's run is in, and whose run it is: a calling run's
   * own; the folder of the runs of boxes that are no run's; or else the folder
   * a client names, through symlinks, such as its command's working
   * directory.
   */
  private async callerFor(
    caller: CallerId,
    start: Start,
  ): Promise<{project: string; user: string}> {
    if (caller.kind === 'run') {
      const run = this.runs.get(caller.run);
      if (run === undefined) {
        throw new ConnectError(`dsh-tau: no run ${caller.run}`, Code.NotFound);
      }
      return {project: run.project, user: run.user};
    }
    if (caller.kind === 'box') {
      await mkdir(this.boxesProject, {recursive: true, mode: 0o700});
      return {project: this.boxesProject, user: caller.owner};
    }
    if (start.project === undefined || !posix.isAbsolute(start.project)) {
      throw new ConnectError(
        'dsh-tau: a run from outside a box names its project, an absolute path',
        Code.InvalidArgument,
      );
    }
    return {project: await realpath(start.project), user: caller.user};
  }

  entry(sessionId: string): Promise<RunEntry> {
    return this.registry.get(this.runOf(sessionId) ?? sessionId);
  }

  async planned(sessionId: string): Promise<PlannedRun<unknown>> {
    return this.plannedOf(await this.registry.get(sessionId));
  }

  list(): Promise<RunEntry[]> {
    return this.registry.entries();
  }

  async prompted(sessionId: string): Promise<void> {
    await this.registry.update(sessionId, {
      promptedAt: this.platform.now().toISOString(),
    });
  }

  async ended(sessionId: string, result: Outcome): Promise<void> {
    await this.registry.update(sessionId, {
      ended: {at: this.platform.now().toISOString(), result},
    });
  }

  /**
   * Keep the result of a session's run, which ended as `outcome` says, in
   * the session's folder: its outputs, which its harness's `collect` gets
   * back from its box, or else what the agent left at the places of its `out`
   * and `replace` files, checked against the run (./result.ts): every one of
   * a run that succeeded, each that fits of one that failed. Throws, keeping
   * nothing, while fleet's gateway cannot be reached.
   * @returns how the run ended, as its result has it.
   */
  async pack(
    sessionId: string,
    outcome: Outcome,
    signal: AbortSignal,
  ): Promise<Outcome> {
    return await this.run(sessionId).box.exclusive(async running => {
      const entry = await this.registry.get(sessionId);
      const kept = this.registry.files(sessionId);
      await mkdir(kept.folder, {recursive: true, mode: 0o700});
      return await packIn(
        running,
        outcome,
        entry.files,
        kept.result,
        this.folder(sessionId).scratch(),
        this.gathering(entry, signal),
      );
    });
  }

  /** How a run's harness gets its outputs back, if it does so itself. */
  private gathering(
    entry: RunEntry,
    signal: AbortSignal,
  ): ((box: CollectBox, into: string) => Promise<Outputs>) | undefined {
    const harness = this.harnesses.get(entry.service);
    const collect = harness?.collect?.bind(harness);
    if (collect === undefined) return undefined;
    return (box, into) => collect(this.plannedOf(entry), box, into, signal);
  }

  /**
   * The result of a session's run that ended, as {@link pack} kept it: tau's
   * archive of how it ended and what it gave back.
   */
  async result(sessionId: string): Promise<AsyncIterable<Uint8Array>> {
    const file = await open(this.registry.files(sessionId).result);
    return file.createReadStream();
  }

  /**
   * Record that a result was first given back of a session's run; its result
   * stays, for the next.
   */
  async finished(sessionId: string): Promise<void> {
    await this.registry.update(sessionId, {
      finishedAt: this.platform.now().toISOString(),
    });
  }

  isRun(sessionId: string): boolean {
    return this.runs.has(sessionId);
  }

  isOccupied(sessionId: string): boolean {
    return this.runs.get(sessionId)?.box.isOccupied() ?? false;
  }

  async released(sessionId: string): Promise<void> {
    await this.registry.update(sessionId, {
      releasedAt: this.platform.now().toISOString(),
    });
  }

  async archivedOnce(sessionId: string): Promise<void> {
    await this.registry.update(sessionId, entry =>
      entry.archivedAt === undefined
        ? {archivedAt: this.platform.now().toISOString()}
        : {},
    );
  }

  /**
   * The last of what used a session's box left it: for a run that ended, the
   * archive grace starts again from now.
   */
  private used(sessionId: string): void {
    const at = this.platform.now().toISOString();
    this.registry
      .update(sessionId, entry =>
        entry.ended === undefined ? {} : {usedAt: at},
      )
      .catch(() => {
        // Forgotten meanwhile: nothing to start again.
      });
  }

  cwdOf(sessionId: string): string | undefined {
    return this.of(sessionId)?.cwd;
  }

  /**
   * dsh runs a run's session's work in its project, a folder on the host, which
   * is the agent's working directory in the box.
   */
  boxPath(sessionId: string, path: string): string {
    const run = this.of(sessionId);
    if (run === undefined) return path;
    if (path === run.project) return run.cwd;
    return path.startsWith(`${run.project}/`)
      ? `${run.cwd}${path.slice(run.project.length)}`
      : path;
  }

  async boxFor(
    sessionId: string,
    signal: AbortSignal = UNCANCELLED,
  ): Promise<RunBox | undefined> {
    // Released at once: a box nothing occupies afterwards is stopped once it
    // has been idle long enough.
    const held = await onceReached(
      () => this.hold(sessionId, {kind: 'call', id: 'boxFor'}),
      {
        platform: this.platform,
        signal,
        waiting: error => {
          this.platform.log(
            `${sessionId} goes on once fleet's gateway, which cannot be reached, is back: ${messageOf(error)}`,
          );
        },
      },
    );
    held?.release();
    return held?.box;
  }

  async hold(sessionId: string, occupant: Occupant): Promise<Held | undefined> {
    return await this.of(sessionId)?.box.hold(occupant);
  }

  occupy(sessionId: string, occupant: Occupant): () => void {
    return this.of(sessionId)?.box.occupy(occupant) ?? (() => {});
  }

  async runEnded(sessionId: string): Promise<void> {
    await this.runs.get(sessionId)?.box.runEnded();
  }

  /**
   * Start a session's box, set up again if it is gone; a session that is not a
   * run's fails.
   */
  async start(sessionId: string): Promise<void> {
    await this.run(sessionId).box.start();
  }

  /** Stop a session's box, which keeps what is in it. */
  async stop(sessionId: string): Promise<void> {
    await this.run(sessionId).box.stop();
  }

  /**
   * Remove a session's box, running or not, while the session is archived:
   * its registry entry and its folder stay, so the run's result does, and
   * {@link boxFor} fails until {@link unarchive}, after which it sets the box
   * up again. A box that is gone is let be.
   */
  async archive(sessionId: string): Promise<void> {
    await this.runs.get(sessionId)?.box.archive();
  }

  unarchive(sessionId: string): void {
    this.runs.get(sessionId)?.box.unarchive();
  }

  isArchived(sessionId: string): boolean {
    return this.runs.get(sessionId)?.box.isArchived() ?? false;
  }

  /**
   * Remove a session's box, running or not, its registry entry and its
   * folder. A box removed by other means leaves only the entry.
   */
  async remove(sessionId: string): Promise<void> {
    const run = this.run(sessionId);
    await run.box.remove(async () => {
      await this.registry.delete(sessionId);
      this.runs.delete(sessionId);
      this.boxes.delete(run.box.box);
      for (const [member, of] of this.members) {
        if (of === sessionId) this.members.delete(member);
      }
    });
  }

  /**
   * Stop following the boxes, and stop those started: nothing uses them once
   * the runs close.
   */
  async close(): Promise<void> {
    await Promise.all(
      [...this.runs].map(async ([sessionId, run]) => {
        await run.box.close().catch((error: unknown) => {
          this.platform.log(
            `could not stop the box of ${sessionId}: ${messageOf(error)}`,
          );
        });
      }),
    );
  }

  /**
   * The run whose box `box` is, and its user, if any: whose runs a call from
   * it makes.
   */
  runOfBox(box: string): {run: string; user: string} | undefined {
    const run = this.boxes.get(box);
    const user = run === undefined ? undefined : this.runs.get(run)?.user;
    return run === undefined || user === undefined ? undefined : {run, user};
  }

  /** A run's folder, in which its harness keeps its files. */
  private folder(sessionId: string): RunFolder {
    const dir = this.registry.files(sessionId).folder;
    return {
      dir,
      scratch: () => join(dir, `scratch-${this.platform.newId()}`),
    };
  }

  /** A run, as its harness's hooks are given it. */
  private plannedOf(entry: RunEntry): PlannedRun<unknown> {
    return {
      id: entry.sessionId,
      service: entry.service,
      agent: entry.agent,
      caller: entry.caller,
      project: entry.project,
      folder: this.folder(entry.sessionId),
      cwd: entry.cwd,
      files: entry.files,
      prompt: entry.prompt,
      init: entry.init,
      box: entry.boxAsk,
      harness: entry.harness,
    };
  }

  /** The run a session is, or is a member of, if any. */
  private of(sessionId: string): Run | undefined {
    const run = this.runOf(sessionId);
    return run === undefined ? undefined : this.runs.get(run);
  }

  /** A run's session; another fails. */
  private run(sessionId: string): Run {
    const run = this.runs.get(sessionId);
    if (run === undefined) {
      throw new Error(`dsh-tau: no run ${sessionId}`);
    }
    return run;
  }

  /** A session's box, followed from now on. */
  private sessionBox(sessionId: string, box: string): SessionBox {
    const kept = new SessionBox({
      sessionId,
      box,
      fleet: this.fleet,
      platform: this.platform,
      idleStopMs: this.idleStopMs,
      rebuild: () => this.rebuild(sessionId),
      vacated: () => {
        this.used(sessionId);
      },
      moved: (from, to) => {
        if (this.boxes.get(from) === sessionId) this.boxes.delete(from);
        this.boxes.set(to, sessionId);
      },
    });
    this.boxes.set(box, sessionId);
    kept.follow();
    return kept;
  }
}

/**
 * What a harness's `admit` gives. A failure that is no refusal of Connect's is
 * a call that does not fit its agent, or breaks the spec, which is its
 * caller's to change.
 */
async function admitted(
  admit: Admit<unknown>,
  folder: RunFolder,
  signal: AbortSignal,
): Promise<Admission<unknown>> {
  try {
    return await admit(folder, signal);
  } catch (error) {
    if (error instanceof ConnectError) throw error;
    throw new ConnectError(
      messageOf(error),
      Code.InvalidArgument,
      undefined,
      undefined,
      error,
    );
  }
}

/**
 * Why a run's box was not made, as its submitter is told it: `error`, the
 * gateway's, or, for what the gateway has not, `image` or a volume, what to do
 * about it. Both are `failed_precondition`, not the gateway's `not_found`,
 * which in tau says there is no such agent.
 */
function unmade(error: unknown, image: string | undefined): unknown {
  const reason = reasonOf(error);
  if (reason === Reason.NO_IMAGE && image !== undefined) {
    return lacking(
      `the run asks for the image ${image}, which fleet's gateway has not admitted; ` +
        `\`fleet image admit ${image} <image>\` admits one by that name`,
      error,
    );
  }
  if (reason === Reason.NO_VOLUME) {
    return lacking(
      `${ConnectError.from(error).rawMessage} that the run's caller holds; \`fleet volume list\` lists those it does, ` +
        'and a box gives one it only mounts by its path there',
      error,
    );
  }
  return error;
}

/** A refusal of a run for what fleet's gateway has not, as `why` says. */
function lacking(why: string, cause: unknown): ConnectError {
  return new ConnectError(
    `dsh-tau: ${why}`,
    Code.FailedPrecondition,
    undefined,
    undefined,
    cause,
  );
}

/** A box as a harness furnishes it. */
function furnishing(box: FleetBoxPort): FurnishBox {
  return {
    id: box.id,
    api: box.api,
    put: (archive, to) => box.put(archive, to),
  };
}
