/**
 * The TAF runner, as dsh-tau's harness (docs/dsh-taf/taf/index.md): served as
 * fleet's service `taf`, tau's `Agents` and `Runs`
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md) and taf.v1's
 * `Tafs` and `Registry`
 * (https://github.com/TauFleet/tau/blob/dev/docs/taf/rpc.md), each call
 * served by dsh-tau for its caller. Its agents are the TAFs registered with it
 * (./tafs.ts); a run of one, or of a TAF a call brings, is admitted, laid out
 * and given its init by tau's runner helpers (./admission.ts, ./init.ts), and
 * dsh-tau runs it, a dsh session with the `taf` preset in a box of its own.
 * Its service's package is tau's, its client, so every box made with `taf` has
 * the `tau` command and SDK, which call agents through the gateway's `tau`,
 * and run the TAFs a call brings, and register TAFs, here.
 * @module @sleepymug/dsh-taf/taf/harness
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {Agents, Runs} from '@sleepymug/tau/rpc';
import type {
  Admit,
  Harness,
  HarnessBackend,
  Start,
} from '@sleepymug/dsh-tau/harness';
import type {Platform} from '@sleepymug/dsh-tau/platform';
import type {StartModelChoice} from '@sleepymug/dsh-tau/start-model';
import {packTree} from '@sleepymug/fleet-protocol/pack';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {FLEET_TAF_SERVICE} from '@sleepymug/tau/fleet';
import {
  Registry,
  routes,
  routesDescriptors,
  type TafBackend,
  Tafs,
} from '@sleepymug/tau/taf/rpc';
import {admit, layoutOf, type TafPlan} from './admission.ts';
import {runInit} from './init.ts';
import {FOLDERS, SELF} from './layout.ts';
import type {TafStore} from './tafs.ts';

/** The agent preset of a TAF's run's session, which the patch declares. */
export const PRESET = 'taf';

/** tau, as installed beside dsh-taf: the service's package, its client. */
export const TAU_PACKAGE: string = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/tau/package.json'),
);

/** What the service is, for whoever lists the services, and a box's README. */
export const DESCRIPTION =
  'Runs TAFs, each a dsh session in a box of its own: those registered with it, its agents, by name, and those a call brings, by their directory.';

/** What the service's command does, for a box's README. */
export const COMMANDS: Record<string, string> = {
  tau:
    'Calls an agent and waits for it, `tau run <agent> name=value name:=json …`, the agent by its name, as `tau agents` ' +
    'lists them, or a TAF by its directory, such as `./plan-trip`, a pair for each file and arg, as `tau usage <agent>` ' +
    'shows them, printing its result as JSON; or starts it, `tau start`, so that several run at once, for ' +
    '`tau finish <id> name=path …`, given where the outputs go; `tau register <dir>` keeps a TAF as an agent, by its ' +
    'name; `tau exec <script>` runs a script on its SDK; `tau --help` says the rest.',
};

/**
 * How a box's programs use the service's package, its client, for a box's
 * README; and where its TAF.md says what an agent takes and a run promises.
 */
export const CLIENT: string =
  '`defaultClient()`, from `@sleepymug/tau`, calls agents, as the `tau` command does, in a script written for the ' +
  'task at hand that `tau exec <script>` runs: `const tau = await defaultClient(); await tau.run(agent, call)` runs ' +
  'one and waits, giving its result, `{ result, ok, text, failure }`, the agent by its name, or `{ taf: dir }`; ' +
  '`start` gives a run, whose `finish` and `release` let several run at once. What a call is, and what a run ' +
  `promises: ${BOX_LAYOUT.services}/${FLEET_TAF_SERVICE}/TAF.md.`;

/** What a box made with the service runs `tau` through: its fleet adaptor. */
export const ENV: Record<string, string> = {TAU_ADAPTOR: 'fleet'};

/** What the model is told of its box set up again. */
export const NOTICE: string =
  `Your container was set up again, as it was when your run began, before any init: ${SELF}, ${FOLDERS.in}, ` +
  `${FOLDERS.replace} and ${FOLDERS.out} hold again what they held then, and whatever else you changed or installed there is gone. ` +
  "What your container's services did stands, so do not do it again.";

/** What the TAF runner is built on. */
export interface TafHarnessDeps {
  /** The TAFs registered, its agents. */
  tafs: TafStore;
  /** The model a run's session starts on. */
  model: StartModelChoice;
  /** The image of a run whose TAF asks for none; the gateway's without it. */
  image?: string;
  platform: Platform;
}

/** The TAF runner, as dsh-tau serves it. */
export function tafHarness({
  tafs,
  model,
  image,
  platform,
}: TafHarnessDeps): Harness<TafPlan> {
  const admitting =
    (
      taf: AsyncIterable<Uint8Array>,
      call: AsyncIterable<Uint8Array>,
      start: Start,
    ): Admit<TafPlan> =>
    folder =>
      admit(taf, call, {
        agent: start.agent,
        folder,
        ...(image === undefined ? {} : {image}),
      });
  return {
    service: {
      name: FLEET_TAF_SERVICE,
      description: DESCRIPTION,
      schema: routesDescriptors(),
      services: [Agents, Runs, Tafs, Registry],
      package: TAU_PACKAGE,
      env: ENV,
      commands: COMMANDS,
      client: CLIENT,
      routes: backendOf =>
        routes(context => tafBackend(backendOf(context), tafs, admitting)),
    },
    boxServices: [FLEET_TAF_SERVICE],
    preset: PRESET,
    resetNotice: NOTICE,
    startModel: () => model.current(),
    agents: async () => await tafs.agents(),
    describe: async name => tafs.describe(name),
    admit: (call, start, folder, signal) =>
      admitting(tafs.archive(start.agent), call, start)(folder, signal),
    furnish: async (run, box) => {
      await box.put(packTree(layoutOf(run.folder)), '/');
    },
    init: (run, box, signal) => runInit(run, box, signal, platform.log),
  };
}

/**
 * A caller's runs, as tau's routes serve them: dsh-tau's, and a run of a TAF
 * a call brings through the same run's life, and the TAFs registered.
 */
function tafBackend(
  runs: HarnessBackend<TafPlan>,
  tafs: TafStore,
  admitting: (
    taf: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: Start,
  ) => Admit<TafPlan>,
): TafBackend {
  return {
    agents: signal => runs.agents(signal),
    describe: (name, signal) => runs.describe(name, signal),
    submit: (call, start, signal) => runs.submit(call, start, signal),
    status: (id, signal) => runs.status(id, signal),
    result: (id, signal) => runs.result(id, signal),
    trace: (id, signal) => runs.trace(id, signal),
    release: id => runs.release(id),
    runs: signal => runs.runs(signal),
    submitTaf: (taf, call, start, signal) =>
      runs.start(start, admitting(taf, call, start), signal),
    register: (name, taf) => tafs.register(name, taf),
    unregister: async name => {
      await tafs.unregister(name);
    },
  };
}
