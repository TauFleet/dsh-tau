/**
 * The TAU runner, as dsh-arun's harness (docs/dsh-tau/tau/index.md): served as
 * fleet's service `tau`, arun's `Agents` and `Runs`
 * (https://github.com/TauFleet/arun/blob/dev/docs/spec/rpc.md) and tau's
 * `Taus` and `Registry`
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md), each call
 * served by dsh-arun for its caller. Its agents are the TAUs registered with it
 * (./taus.ts); a run of one, or of a TAU a call brings, is admitted, laid out
 * and given its init by tau's runner helpers (./admission.ts, ./init.ts), and
 * dsh-arun runs it, a dsh session with the `tau` preset in a box of its own.
 * Its service's package is tau's, its client, so every box made with `tau` has
 * the `tau` command and SDK, which call agents through the gateway's `arun`,
 * and run the TAUs a call brings, and register TAUs, here.
 * @module @sleepymug/dsh-tau/tau/harness
 */

import {createRequire} from 'node:module';
import {dirname} from 'node:path';
import {Agents, Runs} from '@sleepymug/arun/rpc';
import type {
  Admit,
  Harness,
  HarnessBackend,
  Start,
} from '@sleepymug/dsh-arun/harness';
import type {Platform} from '@sleepymug/dsh-arun/platform';
import {packTree} from '@sleepymug/fleet-protocol/pack';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {
  FLEET_TAU_SERVICE,
  Registry,
  routes,
  routesDescriptors,
  type TauBackend,
  Taus,
} from '@sleepymug/tau/rpc';
import {admit, layoutOf, type TauPlan} from './admission.ts';
import {runInit} from './init.ts';
import {FOLDERS, SELF} from './layout.ts';
import type {TauModelChoice} from './model.ts';
import type {TauStore} from './taus.ts';

/** The agent preset of a TAU's run's session, which the patch declares. */
export const PRESET = 'tau';

/** tau, as installed beside dsh-tau: the service's package, its client. */
export const TAU_PACKAGE: string = dirname(
  createRequire(import.meta.url).resolve('@sleepymug/tau/package.json'),
);

/** What the service is, for whoever lists the services, and a box's README. */
export const DESCRIPTION =
  'Runs TAUs, each a dsh session in a box of its own: those registered with it, its agents, by name, and those a call brings, by their directory.';

/** What the service's command does, for a box's README. */
export const COMMANDS: Record<string, string> = {
  tau:
    'Calls an agent and waits for it, `tau run <agent> name=value name:=json …`, the agent by its name, as `tau agents` ' +
    'lists them, or a TAU by its directory, such as `./plan-trip`, a pair for each file and arg, as `tau usage <agent>` ' +
    'shows them, printing its result as JSON; or starts it, `tau start`, so that several run at once, for ' +
    '`tau finish <id> name=path …`, given where the outputs go; `tau register <dir>` keeps a TAU as an agent, by its ' +
    'name; `tau exec <script>` runs a script on its SDK; `tau --help` says the rest.',
};

/**
 * How a box's programs use the service's package, its client, for a box's
 * README; and where its TAU.md says what an agent takes and a run promises.
 */
export const CLIENT: string =
  '`defaultClient()`, from `@sleepymug/tau`, calls agents, as the `tau` command does, in a script written for the ' +
  'task at hand that `tau exec <script>` runs: `const tau = await defaultClient(); await tau.run(agent, call)` runs ' +
  'one and waits, giving its result, `{ result, ok, text, failure }`, the agent by its name, or `{ tau: dir }`; ' +
  '`start` gives a run, whose `finish` and `release` let several run at once. What a call is, and what a run ' +
  `promises: ${BOX_LAYOUT.services}/${FLEET_TAU_SERVICE}/TAU.md.`;

/** What a box made with the service runs `tau` through: its fleet adaptor. */
export const ENV: Record<string, string> = {TAU_ADAPTOR: 'fleet'};

/** What the model is told of its box set up again. */
export const NOTICE: string =
  `Your container was set up again, as it was when your run began, before any init: ${SELF}, ${FOLDERS.in}, ` +
  `${FOLDERS.replace} and ${FOLDERS.out} hold again what they held then, and whatever else you changed or installed there is gone. ` +
  "What your container's services did stands, so do not do it again.";

/** What the TAU runner is built on. */
export interface TauHarnessDeps {
  /** The TAUs registered, its agents. */
  taus: TauStore;
  /** The model a run's session starts on. */
  model: TauModelChoice;
  /** The image of a run whose TAU asks for none; the gateway's without it. */
  image?: string;
  platform: Platform;
}

/** The TAU runner, as dsh-arun serves it. */
export function tauHarness({
  taus,
  model,
  image,
  platform,
}: TauHarnessDeps): Harness<TauPlan> {
  const admitting =
    (
      tau: AsyncIterable<Uint8Array>,
      call: AsyncIterable<Uint8Array>,
      start: Start,
    ): Admit<TauPlan> =>
    folder =>
      admit(tau, call, {
        agent: start.agent,
        folder,
        ...(image === undefined ? {} : {image}),
      });
  return {
    service: {
      name: FLEET_TAU_SERVICE,
      description: DESCRIPTION,
      schema: routesDescriptors(),
      services: [Agents, Runs, Taus, Registry],
      package: TAU_PACKAGE,
      env: ENV,
      commands: COMMANDS,
      client: CLIENT,
      routes: backendOf =>
        routes(context => tauBackend(backendOf(context), taus, admitting)),
    },
    boxServices: [FLEET_TAU_SERVICE],
    preset: PRESET,
    resetNotice: NOTICE,
    startModel: () => model.current(),
    agents: async () => await taus.agents(),
    describe: async name => taus.describe(name),
    admit: (call, start, folder, signal) =>
      admitting(taus.archive(start.agent), call, start)(folder, signal),
    furnish: async (run, box) => {
      await box.put(packTree(layoutOf(run.folder)), '/');
    },
    init: (run, box, signal) => runInit(run, box, signal, platform.log),
  };
}

/**
 * A caller's runs, as tau's routes serve them: dsh-arun's, and a run of a TAU
 * a call brings through the same run's life, and the TAUs registered.
 */
function tauBackend(
  runs: HarnessBackend<TauPlan>,
  taus: TauStore,
  admitting: (
    tau: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: Start,
  ) => Admit<TauPlan>,
): TauBackend {
  return {
    agents: signal => runs.agents(signal),
    describe: (name, signal) => runs.describe(name, signal),
    submit: (call, start, signal) => runs.submit(call, start, signal),
    status: (id, signal) => runs.status(id, signal),
    result: (id, signal) => runs.result(id, signal),
    trace: (id, signal) => runs.trace(id, signal),
    release: id => runs.release(id),
    runs: signal => runs.runs(signal),
    submitTau: (tau, call, start, signal) =>
      runs.start(start, admitting(tau, call, start), signal),
    register: (name, tau) => taus.register(name, tau),
    unregister: async name => {
      await taus.unregister(name);
    },
  };
}
