/**
 * What a harness gives dsh-tau, and what dsh-tau gives back
 * (docs/dsh-tau/index.md#harnesses): a harness is a fleet service whose agents
 * run as dsh sessions in boxes of fleet's gateway, a tau backend. It says how
 * a call of one of its agents is admitted into a run's plan, kept in the run's
 * folder; how a run's box is furnished from the plan, the same each time it is
 * set up; and, if it has one, a step before the prompt. dsh-tau keeps the
 * runs, their boxes and their sessions, and serves the harness's service, each
 * call as its caller's.
 * @module @sleepymug/dsh-tau/harness
 */

import type {Client, ConnectRouter, HandlerContext} from '@connectrpc/connect';
import type {Agent, CallFile} from '@sleepymug/tau/api';
import type {Backend} from '@sleepymug/tau/rpc';
import type {ServiceDefinition} from '@sleepymug/fleet';
import type {Box} from '@sleepymug/fleet-protocol/box';

/** A box's API, `fleet.box.v1.Box`, as a Connect client. */
export type BoxApi = Client<typeof Box>;

/**
 * Who calls, as fleet's gateway says it, never as the request does, as a run
 * keeps it: a client of the gateway, as its user; a run of this dsh's, of any
 * harness, from its box, or a box made under it, `box`, the run's user's; or
 * any other box, as one of another backend's runs, its owner's.
 */
export type CallerId =
  | {readonly kind: 'client'; readonly user: string}
  | {
      readonly kind: 'run';
      readonly run: string;
      readonly user: string;
      /** The box the call came from, the run's or one made under it. */
      readonly box: string;
    }
  | {readonly kind: 'box'; readonly box: string; readonly owner: string};

/**
 * Who calls, and the caps it holds of the harness's service, as the gateway
 * says them (https://github.com/TauFleet/fleet/blob/dev/docs/fleet-gateway/caps.md),
 * each `<class>` or `<class>/<param>`, as `run/<id>` for each run it reaches.
 */
export type Caller = CallerId & {readonly caps: readonly string[]};

/** The user whose call `caller` makes. */
export function userOf(caller: CallerId): string {
  return caller.kind === 'box' ? caller.owner : caller.user;
}

/** Who a caller is, as its run keeps it, without what it holds. */
export function idOf(caller: CallerId): CallerId {
  switch (caller.kind) {
    case 'client':
      return {kind: 'client', user: caller.user};
    case 'run':
      return {kind: 'run', run: caller.run, user: caller.user, box: caller.box};
    default:
      return {kind: 'box', box: caller.box, owner: caller.owner};
  }
}

/**
 * The caps of the harness's service a caller holds, and those the harness
 * makes for it, each named without the service's name, `<class>/<param>`,
 * of a class its service's `caps` declares.
 */
export interface CallerCaps {
  /** Whether the caller holds `cap`. */
  holds(cap: string): boolean;
  /**
   * Create the instance `cap`, granted to the caller's line: its box, those
   * it was made for, on up, and its user.
   */
  create(cap: string): Promise<void>;
  /** Destroy the instance `cap`: none holds it after. */
  destroy(cap: string): Promise<void>;
}

/** What a submit says of its run, as tau's `Runs.Submit` begins. */
export interface Start {
  /** The agent the run is of, which names it. */
  readonly agent: string;
  /** The caller's folder, absolute, for a client of the gateway. */
  readonly project?: string;
}

/** A run's own folder, in the dsh home, where its harness keeps its files. */
export interface RunFolder {
  /** The folder, which is removed as the run is forgotten. */
  readonly dir: string;
  /** A new folder's path in it, made by whoever uses it, and removed after. */
  scratch(): string;
}

/**
 * A file of a run's call, as the call has it, checked against its agent, with
 * where the run's box has it, and what the agent's description says it is.
 */
export type PlacedFile = CallFile & {
  readonly place: string;
  readonly description?: string;
};

/** What a run's box is made with, beside dsh-tau's own labels and grants. */
export interface BoxAsk {
  /** An admitted image, by its name; the gateway's `default` without it. */
  readonly image?: string;
  /** The environment of every process in the box. */
  readonly env?: Readonly<Record<string, string>>;
  /** Labels of the harness's own, under dsh-tau's, which win. */
  readonly labels?: Readonly<Record<string, string>>;
  /**
   * The caps this run's box is granted, beside those every box made for its
   * maker holds and the harness's `grant`, each its maker's, such as the
   * gateway's own `fleet:call`, as the run's agent asks, which brings the
   * fleet SDK.
   */
  readonly grant?: readonly string[];
}

/** What dsh-tau keeps of a run's plan, and does with it. */
export interface RunPlan {
  /** The agent's working directory in the box. */
  readonly cwd: string;
  /**
   * Each file of the call, by name, with where the box has it: what the run
   * gives back is got from its place, unless the harness collects it itself.
   */
  readonly files: Readonly<Record<string, PlacedFile>>;
  /** The session's first message. */
  readonly prompt: string;
  /** Whether the harness's `init` runs before the prompt. */
  readonly init: boolean;
  readonly box: BoxAsk;
}

/** A call admitted: the run's plan, and the harness's own part of it. */
export interface Admission<H> {
  readonly run: RunPlan;
  /** Kept with the run, as JSON, which only the harness reads. */
  readonly harness: H;
}

/**
 * Admit a run's call into its plan, keeping what the harness needs in the
 * run's folder; no box is made yet. A `ConnectError` fails the submit as it is;
 * any other, as `invalid_argument`.
 */
export type Admit<H> = (
  folder: RunFolder,
  signal: AbortSignal,
) => Promise<Admission<H>>;

/** A run, as a harness's hooks are given it. */
export interface PlannedRun<H> extends RunPlan {
  /** Its id, its dsh session's. */
  readonly id: string;
  /** The harness's service, whose run it is. */
  readonly service: string;
  readonly agent: string;
  /** Its submitter. */
  readonly caller: CallerId;
  /** The dsh workspace's folder the session is in. */
  readonly project: string;
  readonly folder: RunFolder;
  readonly harness: H;
}

/** A run's box, started, as a hook uses it. */
export interface RunBox {
  /** Its id, the gateway's. */
  readonly id: string;
  readonly api: BoxApi;
}

/** A run's box, started, as it is furnished. */
export interface FurnishBox extends RunBox {
  /** Unpack a tar archive into a folder of the box's. */
  put(archive: AsyncIterable<Uint8Array>, to: string): Promise<void>;
}

/** A run's box, started, as what its run gives back is got from it. */
export interface CollectBox extends RunBox {
  /** A folder's contents, or a file under its own name, as a tar archive. */
  get(from: string): AsyncIterable<Uint8Array>;
}

/**
 * Where each output of a run is on this host, by its file's name: what the
 * run gives back of each `out` and `replace` file.
 */
export type Outputs = Readonly<Record<string, string>>;

/**
 * What a run's init decided: the run is done without the agent, which gave
 * `text`; or the session is given `prompt`.
 */
export type InitStep =
  | {readonly next: 'done'; readonly text: string}
  | {readonly next: 'prompt'; readonly prompt: string};

/** The model a run's session starts on. */
export interface StartModel {
  /** A provider of dsh's and its id of a model; dsh's default without it. */
  readonly route?: {readonly provider: string; readonly model: string};
  /** The reasoning effort, as the route's provider names it. */
  readonly reasoningEffort?: string;
}

/** A harness's runs, as one caller reaches them: tau's `Backend`, and more. */
export interface HarnessBackend<H = unknown> extends Backend {
  readonly caller: Caller;
  /** The caps of the harness's service the caller holds, and makes. */
  readonly caps: CallerCaps;
  /**
   * Start a run whose call `admit` admits, as an RPC of the harness's own
   * brings it: the same run's life as `submit`'s; gives its id.
   */
  start(start: Start, admit: Admit<H>, signal: AbortSignal): Promise<string>;
}

/**
 * The fleet service a harness is served as, whose routes are given its runs as
 * each call's caller reaches them. Without routes of its own, it serves tau's
 * `Agents` and `Runs`, as tau's `routes` does, and its schema and services
 * are tau's.
 */
export interface HarnessService<H = unknown> extends Omit<
  ServiceDefinition,
  'id' | 'routes' | 'schema' | 'services'
> {
  readonly schema?: ServiceDefinition['schema'];
  readonly services?: ServiceDefinition['services'];
  routes?(
    backendOf: (context: HandlerContext) => HarnessBackend<H>,
  ): (router: ConnectRouter) => void;
}

/** What a harness gives dsh-tau. */
export interface Harness<H = unknown> {
  /**
   * Its fleet service, whose name the gateway's `tau` gives its runs' ids
   * with, `<name>/<id>`.
   */
  readonly service: HarnessService<H>;
  /**
   * The caps each run's box is granted, beside those every box made for its
   * maker holds, such as its own service's `call`, which brings its client.
   */
  readonly grant?: readonly string[];
  /** The dsh agent preset its runs' sessions are made with. */
  readonly preset: string;
  /** What the model is told once its box was set up again. */
  readonly resetNotice: string;
  /** The model a run's session starts on now; dsh's default without it. */
  startModel?(): StartModel;
  /** Its agents, described, as `caller` sees them. */
  agents(caller: Caller, signal: AbortSignal): Promise<readonly Agent[]>;
  /** Its agent `name`, described; `not_found` for none. */
  describe(name: string, caller: Caller, signal: AbortSignal): Promise<Agent>;
  /**
   * Admit a call of its agent `start.agent`, as `Runs.Submit` brings it from
   * `caller`.
   */
  admit(
    call: AsyncIterable<Uint8Array>,
    start: Start,
    folder: RunFolder,
    signal: AbortSignal,
    caller: Caller,
  ): Promise<Admission<H>>;
  /**
   * Lay a started box out for a run from its plan: as the run begins, and each
   * time its box is set up again, the same.
   */
  furnish(
    run: PlannedRun<H>,
    box: FurnishBox,
    signal: AbortSignal,
  ): Promise<void>;
  /**
   * For a run whose plan has `init`, before its prompt, in its box, which it
   * occupies; the signal ends it, as the run is released or dsh stops.
   */
  init?(
    run: PlannedRun<H>,
    box: RunBox,
    signal: AbortSignal,
  ): Promise<InitStep>;
  /**
   * Get back what a run gives when it ended, from its box, which it
   * occupies, into `into`, a folder of this host's that dsh-tau removes once
   * it packed the result: where each output is, by its file's name. dsh-tau
   * checks them, as tau asks of a run's outputs, which fails the run if they
   * do not fit its files, and packs the result. Without it, each output is
   * what is at its file's place, as `fetchOutputs` of
   * `@sleepymug/dsh-tau/files` gets it.
   */
  collect?(
    run: PlannedRun<H>,
    box: CollectBox,
    into: string,
    signal: AbortSignal,
  ): Promise<Outputs>;
}

/** A harness served, until it is closed. */
export interface Served<H = unknown> {
  /** The digest of its service's spec, the gateway's. */
  readonly spec: string;
  /** Its runs, as `caller` reaches them. */
  backendFor(caller: Caller): HarnessBackend<H>;
  /** Close its service, and let its runs be no harness's. */
  close(): void;
}

/** `ctx.tauBackend`: what serves harnesses. */
export interface TauBackend {
  /**
   * Serve a harness: its service registered with the gateway, its runs run
   * here. Settles once the service is registered; refused as the gateway
   * refuses it, as `NAME_TAKEN`.
   */
  serve<H>(harness: Harness<H>): Promise<Served<H>>;
}
