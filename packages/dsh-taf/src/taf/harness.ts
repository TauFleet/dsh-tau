/**
 * The TAF runner, as dsh-tau's harness (docs/dsh-taf/taf/index.md): served as
 * fleet's service `taf`, tau's `Agents` and `Runs`
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/rpc.md) and taf.v1's
 * `Tafs` and `Registry`
 * (https://github.com/TauFleet/tau/blob/dev/docs/taf/rpc.md), each call
 * served by dsh-tau for its caller. Its agents are the TAFs its caller's user
 * registered with it (./tafs.ts); a run of one, or of a TAF a call brings, is
 * admitted, laid out and given its init by tau's runner helpers
 * (./admission.ts, ./init.ts), and dsh-tau runs it, a dsh session with the
 * `taf` preset in a box of its own. Its service's client is tau's, which a
 * box made with the gateway's own `tau` has, as every run's box is: the `tau`
 * command and SDK, which call agents through the gateway's `tau`, and run the
 * TAFs a call brings, and register TAFs, here.
 * @module @sleepymug/dsh-taf/taf/harness
 */

import {Code, ConnectError} from '@connectrpc/connect';
import {Agents, Runs} from '@sleepymug/tau/rpc';
import {
  type Admit,
  type Harness,
  type HarnessBackend,
  type Start,
  userOf,
} from '@sleepymug/dsh-tau/harness';
import type {Platform} from '@sleepymug/dsh-tau/platform';
import type {StartModelChoice} from '@sleepymug/dsh-tau/start-model';
import {packTree} from '@sleepymug/fleet-protocol/pack';
import {BOX_LAYOUT} from '@sleepymug/fleet-protocol/layout';
import {CALL_CAP} from '@sleepymug/fleet-protocol/wire';
import {FLEET_TAF_SERVICE, FLEET_TAU_SERVICE} from '@sleepymug/tau/fleet';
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
import type {TafStores} from './tafs.ts';

/** The agent preset of a TAF's run's session, which the patch declares. */
export const PRESET = 'taf';

/** What the service is, for whoever lists the services, and a box's README. */
export const DESCRIPTION =
  'Runs TAFs, each a dsh session in a box of its own: those registered with it, its agents, by name, and those a call brings, by their directory.';

/**
 * How a box's programs use the service, for a box's README: through tau's
 * client, which the gateway's own `tau` brings; and where tau's TAF.md says
 * what a TAF's call is and a run promises.
 */
export const CLIENT: string =
  "Its client is tau's, `@sleepymug/tau`, the `tau` command and `defaultClient()`, of a box made with the gateway's " +
  `\`${FLEET_TAU_SERVICE}\` too, as every run's box is: \`tau run ./<dir> name=value …\` runs a TAF a call brings, by its ` +
  'directory, here, and `tau register <dir>` keeps one as an agent of this service, by its name, ' +
  `for a box granted \`${FLEET_TAF_SERVICE}:register\`. ` +
  'What a call is, and ' +
  `what a run promises: ${BOX_LAYOUT.services}/${FLEET_TAU_SERVICE}/TAF.md.`;

/** What the model is told of its box set up again. */
export const NOTICE: string =
  `Your container was set up again, as it was when your run began, before any init: ${SELF}, ${FOLDERS.in}, ` +
  `${FOLDERS.replace} and ${FOLDERS.out} hold again what they held then, and whatever else you changed or installed there is gone. ` +
  "What your container's services did stands, so do not do it again.";

/** What the TAF runner is built on. */
export interface TafHarnessDeps {
  /** The TAFs each user registered, its agents. */
  tafs: TafStores;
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
  const serially = serial();
  return {
    service: {
      name: FLEET_TAF_SERVICE,
      description: DESCRIPTION,
      schema: routesDescriptors(),
      services: [Agents, Runs, Tafs, Registry],
      client: CLIENT,
      caps: {
        [REGISTER_CAP]: {
          description:
            "Registering TAFs as its user's agents, by any name, and unregistering them.",
          defaults: {admin: true, user: true},
        },
      },
      routes: backendOf =>
        routes(context =>
          tafBackend(backendOf(context), tafs, admitting, serially),
        ),
    },
    grant: [`${FLEET_TAF_SERVICE}:${CALL_CAP}`],
    preset: PRESET,
    resetNotice: NOTICE,
    startModel: () => model.current(),
    agents: async caller => await tafs(userOf(caller)).agents(),
    describe: async (name, caller) => tafs(userOf(caller)).describe(name),
    admit: (call, start, folder, signal, caller) =>
      admitting(
        tafs(userOf(caller)).archive(start.agent),
        call,
        start,
      )(folder, signal),
    furnish: async (run, box) => {
      await box.put(packTree(layoutOf(run.folder)), '/');
    },
    init: (run, box, signal) => runInit(run, box, signal, platform.log),
  };
}

/**
 * The cap of registering TAFs in its holder's user's registry, and
 * unregistering them, whoever registered them: a user's from the start, and a
 * box's only as it is granted it, since an agent replaced is what its user
 * and the user's other boxes run by its name from then on.
 */
export const REGISTER_CAP = 'register';

/** Operations one after another, by a key, each after the last settled. */
type Serial = <T>(key: string, operation: () => Promise<T>) => Promise<T>;

/** A {@link Serial}, of its own keys. */
function serial(): Serial {
  const last = new Map<string, Promise<unknown>>();
  return (key, operation) => {
    const next = (last.get(key) ?? Promise.resolve()).then(
      operation,
      operation,
    );
    const settled = next.catch(() => {});
    last.set(key, settled);
    void settled.then(() => {
      if (last.get(key) === settled) last.delete(key);
    });
    return next;
  };
}

/**
 * A caller's runs, as tau's routes serve them: dsh-tau's, and a run of a TAF
 * a call brings through the same run's life, and its user's registry, which a
 * holder of {@link REGISTER_CAP} changes, each name's changes one after
 * another.
 */
function tafBackend(
  runs: HarnessBackend<TafPlan>,
  tafs: TafStores,
  admitting: (
    taf: AsyncIterable<Uint8Array>,
    call: AsyncIterable<Uint8Array>,
    start: Start,
  ) => Admit<TafPlan>,
  serially: Serial,
): TafBackend {
  const user = userOf(runs.caller);
  const store = tafs(user);
  /** Refuse a caller that may not change its user's registry. */
  const checkRegisters = (): void => {
    if (!runs.caps.holds(REGISTER_CAP)) {
      throw new ConnectError(
        `dsh-taf: registering and unregistering TAFs takes the cap ${FLEET_TAF_SERVICE}:${REGISTER_CAP}`,
        Code.PermissionDenied,
      );
    }
  };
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
    register: async (name, taf) => {
      checkRegisters();
      await serially(`${user}/${name}`, () => store.register(name, taf));
    },
    unregister: async name => {
      checkRegisters();
      await serially(`${user}/${name}`, () => store.unregister(name));
    },
  };
}
