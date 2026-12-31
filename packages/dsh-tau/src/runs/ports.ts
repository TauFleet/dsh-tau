/**
 * What the runs (./runs.ts) give those that build on them, each as much as it
 * uses: the box world and the preset's plugins, which ask which sessions are a
 * run's and use their boxes ({@link RunBoxes}); and the backend, which
 * submits, watches, finishes and releases runs ({@link RunLifecycle}); and
 * what the runs build on of fleet's gateway ({@link FleetPort}), the fleet
 * SDK's, as a test stands in for it.
 * @module @sleepymug/dsh-tau/runs/ports
 */

import type {Outcome} from '@sleepymug/tau/api';
import type {
  Admit,
  BoxApi,
  Caller,
  CallerId,
  Harness,
  PlannedRun,
  RunBox,
  Start,
} from '../harness.ts';
import type {RunEntry} from './registry.ts';

/** A volume of the gateway's, by its name or its id, in a box. */
export interface BoxMount {
  volume: string;
  /** Where it is in the box. */
  path: string;
  /** Whether the box only reads it. */
  readOnly: boolean;
}

/**
 * What a run's box is made with: the caps every box made for its maker holds,
 * and those `grant` names, as a service's `call`, which brings its client.
 */
export interface BoxSpec {
  env: Record<string, string>;
  /** The caps it is granted beside its defaults, each its maker's. */
  grant: string[];
  /** The box it is made for, whose caps bound its; its user's for none. */
  maker?: string;
  image?: string;
  /** The volumes it mounts; its maker holds each. */
  mounts?: BoxMount[];
}

/**
 * The class of caps of a harness's runs, `run/<id>`, each its submitter's,
 * which it and its line reach.
 */
export const RUN_CAP = 'run';

/** The cap of run `id` of the harness `service`'s. */
export function runCap(service: string, id: string): string {
  return `${service}:${RUN_CAP}/${id}`;
}

/** Who holds a cap of the gateway's: a user, or a box. */
export type CapHolder = {readonly user: string} | {readonly box: string};

/** What the runs use of fleet's gateway: its boxes, and their runs' caps. */
export interface FleetPort {
  /** Make a box, stopped, and give its id. */
  create(spec: BoxSpec): Promise<string>;
  box(id: string): FleetBoxPort;
  /**
   * Create the instance `cap`, `<service>:<class>/<param>`, of a service of
   * this dsh's, granted to `holder`'s line; one there is granted it too.
   */
  createCap(cap: string, holder: CapHolder): Promise<void>;
  /** Destroy the instance `cap` of a service of this dsh's. */
  destroyCap(cap: string): Promise<void>;
}

/** Who holds what a caller makes: its box, or, for a client, its user. */
export function holderOf(caller: CallerId): CapHolder {
  return caller.kind === 'client' ? {user: caller.user} : {box: caller.box};
}

/** A box of the gateway's, as the fleet SDK's `FleetBox` is. */
export interface FleetBoxPort {
  readonly id: string;
  /**
   * Its API, of the box started; a call of a box that is not fails,
   * `NOT_STARTED`.
   */
  readonly api: BoxApi;
  /**
   * Follow its state, until the returned stop: `removed` once the gateway no
   * longer has it.
   */
  watch(listener: (state: BoxState | 'removed') => void): () => void;
  /** Start it, if it is not started: it runs until it is stopped. */
  start(): Promise<void>;
  stop(): Promise<void>;
  remove(): Promise<void>;
  /** Unpack a tar archive into a folder of the box's. */
  put(archive: AsyncIterable<Uint8Array>, to: string): Promise<void>;
  /** A folder's contents, or a file under its own name, as a tar archive. */
  get(from: string): AsyncIterable<Uint8Array>;
}

/** A box's state, as the gateway tells it. */
export type BoxState = 'stopped' | 'starting' | 'started' | 'stopping' | 'gone';

/** Something that needs a run's box running now. */
export interface Occupant {
  /**
   * `turn`: the session's agent is running.
   * `terminal`: a shell open in the box, until it ends.
   * `process`: a process in the box, until it exits.
   * `call`: a request to the box's helper for a caller, while it runs.
   * `file`: a file call served from the box, while it runs.
   */
  kind: 'turn' | 'terminal' | 'process' | 'call' | 'file';
  /** The agent's, shell's, process's or call's own id. */
  id: string;
}

/** A run's box, held by an occupant until the release. */
export interface Held {
  box: RunBox;
  release: () => void;
}

/** A run set up. */
export interface Started {
  /** The session the run is, minted here, which is the run's id. */
  sessionId: string;
  /** The box's id, the gateway's. */
  box: string;
  /** The session's first message. */
  prompt: string;
}

/**
 * Which sessions work in a run's box, and those boxes, as the box world and
 * the preset's plugins use them: a run's own session, and its members, the
 * sessions it started, as dsh's subagents, and those they did, each of which
 * works in the run's box as the run's session does.
 */
export interface RunBoxes {
  /**
   * The run a session is, or is a member of, at once, so that a caller that
   * cannot wait, such as a process's start, can ask; undefined for a session
   * that works in no run's box.
   */
  runOf(sessionId: string): string | undefined;
  /**
   * The registry entry of the run a session is, or is a member of; another
   * session fails.
   */
  entry(sessionId: string): Promise<RunEntry>;
  /**
   * The harness of the run a session is, or is a member of, at once;
   * undefined for another session, or one whose harness is not served now.
   */
  harnessOf(sessionId: string): Harness | undefined;
  /**
   * The agent's working directory in the box of the run a session is, or is a
   * member of; undefined for another session.
   */
  cwdOf(sessionId: string): string | undefined;
  /**
   * Where a path of a session's work is in its run's box: a path in the run's
   * project is in its working directory there, and any other is as it is.
   * A session that works in no run's box keeps its paths.
   */
  boxPath(sessionId: string, path: string): string;
  /**
   * The started box of the run a session is, or is a member of, started if it
   * is not, and set up again from the run's plan if it is gone; or undefined
   * for another session. While the run's session is archived, it fails; while
   * fleet's gateway cannot be reached, it waits, until `signal` aborts.
   */
  boxFor(sessionId: string, signal?: AbortSignal): Promise<RunBox | undefined>;
  /**
   * The box of the run a session is, or is a member of, as {@link boxFor}
   * gives it, occupied by `occupant` from before it is asked for until the
   * release, so it is not stopped for being idle under it; or undefined,
   * occupying nothing, for another session.
   */
  hold(sessionId: string, occupant: Occupant): Promise<Held | undefined>;
  /**
   * Occupy the box of the run a session is, or is a member of: it is not
   * stopped for being idle until the returned release, which only the first
   * call does. Occupy before asking for the box.
   */
  occupy(sessionId: string, occupant: Occupant): () => void;
}

/** The runs, as the backend starts, watches, finishes and releases them. */
export interface RunLifecycle {
  /**
   * The id of the services whose runs these are, each harness's served with it:
   * this dsh home's (../service-id.ts).
   */
  readonly serviceId: string;
  /** Whether a session is a run's: one the runs have, not forgotten. */
  isRun(sessionId: string): boolean;
  /**
   * A session started by `parentId`, as a dsh subagent is, is a member of the
   * run `parentId` is, or is a member of, from now on, until the run is
   * forgotten: it works in the run's box. Gives that run, or undefined, for a
   * parent that works in no run's box, and joins nothing.
   */
  join(sessionId: string, parentId: string): string | undefined;
  /**
   * The run whose box `box` is, the gateway's id of it, and the run's user;
   * undefined for a box that is no run's.
   */
  runOfBox(box: string): {run: string; user: string} | undefined;
  /** A run's registry entry; a session that is not a run's fails. */
  entry(sessionId: string): Promise<RunEntry>;
  /** A run, as its harness's hooks are given it. */
  planned(sessionId: string): Promise<PlannedRun<unknown>>;
  /** Every run's registry entry, oldest first. */
  list(): Promise<RunEntry[]>;
  /** Let a harness's runs be set up, until the returned detach. */
  attach(harness: Harness): () => void;
  /** The harness whose run a session is, if it is served now. */
  harnessOf(sessionId: string): Harness | undefined;
  /**
   * Admit a call of a harness's, set up a box for its run, stopped, and
   * register the session.
   */
  create(
    harness: Harness,
    start: Start,
    caller: Caller,
    admit: Admit<unknown>,
    signal: AbortSignal,
  ): Promise<Started>;
  /** Start a session's box. */
  start(sessionId: string): Promise<void>;
  /** A run's box, held by `occupant`, as {@link RunBoxes.hold} has it. */
  hold(sessionId: string, occupant: Occupant): Promise<Held | undefined>;
  /** Record that a session was given its prompt. */
  prompted(sessionId: string): Promise<void>;
  /**
   * Keep the result of a session's run, which ended as `outcome` says, and give
   * back how it ended, as the result has it. Throws, keeping nothing, while
   * fleet's gateway cannot be reached.
   */
  pack(
    sessionId: string,
    outcome: Outcome,
    signal: AbortSignal,
  ): Promise<Outcome>;
  /** Record that a session's run ended, and how. */
  ended(sessionId: string, result: Outcome): Promise<void>;
  /** The result of a session's run that ended, as {@link pack} kept it. */
  result(sessionId: string): Promise<AsyncIterable<Uint8Array>>;
  /** Record that a session's run's result was first given back. */
  finished(sessionId: string): Promise<void>;
  /** Record that a session's run was released by its caller. */
  released(sessionId: string): Promise<void>;
  /**
   * Record that a session was archived, unless it was before: it is reaped
   * no more.
   */
  archivedOnce(sessionId: string): Promise<void>;
  /** Whether anything occupies a session's box now. */
  isOccupied(sessionId: string): boolean;
  /**
   * A session's run ended: stop its box as soon as nothing occupies it,
   * settling once it is stopped, if nothing does now.
   */
  runEnded(sessionId: string): Promise<void>;
  /**
   * Remove a session's box while the session is archived, keeping its entry and
   * result.
   */
  archive(sessionId: string): Promise<void>;
  /** Let a session that is no longer archived have a box again. */
  unarchive(sessionId: string): void;
  /** Whether a session's box is removed while it is archived. */
  isArchived(sessionId: string): boolean;
  /** Remove a session's box, its registry entry and its folder. */
  remove(sessionId: string): Promise<void>;
}
