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
  'directory, here, and `tau register <dir>` keeps one as an agent of this service, by its name. What a call is, and ' +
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
        [AGENT_CAP]: {
          description:
            'A TAF registered, by its user and name: registering it again, and unregistering it.',
          parameterized: true,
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
 * The class of caps of the TAFs registered, `agent/<user>/<name>`, each its
 * registrant's, which it and its line register again and unregister; by its
 * user too, since each user's TAFs are its own, by any name.
 */
export const AGENT_CAP = 'agent';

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
 * a call brings through the same run's life, and the TAFs its user
 * registered, each registered again and unregistered by its registrant's
 * line alone, one after another.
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
  /** The cap of the agent `name`, which a caller that has it must hold. */
  const registrant = (name: string): string => {
    const cap = `${AGENT_CAP}/${user}/${name}`;
    if (store.has(name) && !runs.caps.holds(cap)) {
      throw new ConnectError(
        `dsh-taf: the agent ${name} is another caller's, which registered it`,
        Code.PermissionDenied,
      );
    }
    return cap;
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
    register: (name, taf) =>
      serially(`${user}/${name}`, async () => {
        const known = store.has(name);
        const cap = registrant(name);
        // Its registrant's before it is kept, so that none is kept without.
        if (!known) await runs.caps.create(cap);
        try {
          await store.register(name, taf);
        } catch (error) {
          if (!known) await runs.caps.destroy(cap).catch(() => {});
          throw error;
        }
      }),
    unregister: name =>
      serially(`${user}/${name}`, async () => {
        const cap = registrant(name);
        await store.unregister(name);
        await runs.caps.destroy(cap);
      }),
  };
}
