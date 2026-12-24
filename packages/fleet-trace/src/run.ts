/**
 * One run of a scenario on a scratch gateway and dsh: a fleet home of its
 * own in a temporary folder, `fleet-gateway` on it, of the fleet fleet-trace
 * is installed with, with the services the scenario starts registered, and
 * the scripted model (./model.ts) its custom provider; a dsh home of its own,
 * whose profile links the dsh-tau fleet-trace is installed with, and after it
 * the scenario's harnesses' bundles, dsh-taf's by default, and fleet-trace's
 * driver (./driver.ts), and has every session on the scripted model through
 * dsh-tau's route `fleet`; dsh itself, fleet-trace's, started on a free port,
 * ready once the scenario's service is registered; there, a run of an agent
 * by its name, or of a TAF, through dsh-taf's service `taf`, and the
 * gateway's `tau` for the run's life, as `tau run --adaptor fleet` does it on
 * the host, or a session given a prompt, as the web UI makes one, through the
 * driver's; and, once
 * it has ended, every run released, every box removed, dsh and the gateway
 * stopped and the temporary folder removed. What the model was sent is
 * left in the output folder: every request, and the last of the scenario's
 * conversation rendered (./render.ts); and how it ended, and the caller's
 * folder after it.
 * @module @sleepymug/fleet-trace/run
 */

import {execFile, spawn, type ChildProcess} from 'node:child_process';
import {
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {createConnection} from 'node:net';
import {tmpdir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {
  type Adaptor,
  type Call,
  createClient,
  createTafClient,
} from '@sleepymug/tau';
import {serviceTransport} from '@sleepymug/fleet-service-client';
import {
  createFleetAdaptor,
  createFleetTafAdaptor,
  FLEET_TAF_SERVICE,
  type FleetOptions,
} from '@sleepymug/tau/fleet';
import {tauPaths} from '@sleepymug/dsh-tau/paths';
import {LABELS} from '@sleepymug/dsh-tau/runs/labels';
import {Fleet} from '@sleepymug/fleet';
import {FileUsers} from '@sleepymug/fleet-gateway/gateway';
import type {Request, Settled} from './driver.ts';
import {ScriptedModel, type Script, type Step} from './model.ts';
import {render} from './render.ts';

/**
 * A scenario file: the agent, or the TAF, and its call, or a session's
 * prompt; the harnesses and the services the scratch gateway and dsh have; the
 * caller's files; and what the model does.
 */
export interface Scenario {
  /**
   * The agent run, by its name, of any harness's service the gateway's `tau`
   * reaches; or, in its place, `taf` or `prompt`.
   */
  agent?: string;
  /**
   * The TAF's directory, relative to the scenario file, run by dsh-taf's
   * service `taf`; or, in its place, `agent` or `prompt`.
   */
  taf?: string;
  /**
   * A prompt, given to a session as the web UI makes one, in the caller's
   * folder, in place of a run.
   */
  prompt?: string;
  /**
   * The service whose registration with the gateway means dsh is ready, a
   * harness's; `taf`, dsh-taf's, by default.
   */
  service?: string;
  /**
   * The harnesses' bundles the scratch profile links after dsh-tau's, each a
   * package's name, as fleet-trace is installed with it, or its folder,
   * relative to the scenario file; dsh-taf's, `@sleepymug/dsh-taf`, by
   * default.
   */
  bundles?: string[];
  /**
   * The services started beside the gateway, each a package's name, as
   * fleet-trace is installed with it, whose one command serves it, such as
   * `@sleepymug/fleet-notes`; none by default.
   */
  services?: string[];
  /** The caller's folder: each file by its relative path, with its text. */
  files?: Record<string, string>;
  /**
   * The run's call, its files and args, as `tau start` takes them; relative
   * paths are the caller's folder's.
   */
  call?: Call;
  /** The model's tool calls, in order, one per turn. */
  steps: Step[];
  /** The model's last answer, after the last step. */
  final: string;
  /**
   * What the model does in the runs the run or the session starts, each by a
   * phrase of its prompt.
   */
  runs?: Script[];
}

/** fleet-trace's own package. */
const TRACE = fileURLToPath(new URL('../', import.meta.url));

/** Where the package `name` is installed, as fleet-trace finds it. */
function packageDir(name: string): string {
  return dirname(
    createRequire(import.meta.url).resolve(`${name}/package.json`),
  );
}

/**
 * The program of the command `command` of the package `name`, or of its one
 * command.
 */
function binOf(name: string, command?: string): string {
  const dir = packageDir(name);
  const {bin = {}} = JSON.parse(
    readFileSync(join(dir, 'package.json'), 'utf8'),
  ) as {bin?: string | Record<string, string>};
  // A package's one command, given as a string, is named for the package.
  const commands = typeof bin === 'string' ? {[basename(name)]: bin} : bin;
  const programs = Object.values(commands);
  const program =
    command !== undefined
      ? commands[command]
      : programs.length === 1
        ? programs[0]
        : undefined;
  if (program === undefined) {
    throw new Error(
      `fleet-trace: ${name} has ${command === undefined ? 'not one command' : `no command ${command}`}`,
    );
  }
  return join(dir, program);
}

/** dsh's command, as fleet-trace is installed with it. */
const DSH = binOf('@deepseek-ai/dsh', 'dsh');

/** The image the boxes run: $FLEET_TRACE_IMAGE, or the gateway's default. */
const IMAGE = process.env.FLEET_TRACE_IMAGE;

/** The scratch gateway's one user, an admin, as whom its clients call. */
const ADMIN = 'fleet-trace';

/** The scripted model, as the scratch gateway's provider and its model. */
const MODEL = {provider: 'mock', id: 'mock-model'};

/** Where the scratch gateway is, and the admin's token its clients say. */
interface ScratchGateway {
  address: string;
  token: string;
}

/**
 * Run a scenario, and write what the model was sent to `out`, which is emptied
 * first.
 * @param signal - interrupts the run, which then cleans up as it does when it
 *     ends.
 */
export async function runScenario(
  scenarioFile: string,
  out: string,
  signal?: AbortSignal,
): Promise<void> {
  const scenario = JSON.parse(readFileSync(scenarioFile, 'utf8')) as Scenario;
  const given = [scenario.agent, scenario.taf, scenario.prompt];
  if (given.filter(field => field !== undefined).length !== 1) {
    throw new Error(
      'fleet-trace: a scenario has an agent or a TAF, with its call, or a prompt',
    );
  }
  const from = dirname(scenarioFile);
  const bundles = (scenario.bundles ?? ['@sleepymug/dsh-taf']).map(bundle =>
    bundle.startsWith('.') || bundle.startsWith('/')
      ? resolve(from, bundle)
      : packageDir(bundle),
  );
  const ready = scenario.service ?? FLEET_TAF_SERVICE;
  rmSync(out, {recursive: true, force: true});
  mkdirSync(join(out, 'requests'), {recursive: true});
  const scratch = mkdtempSync(join(tmpdir(), 'fleet-trace-'));
  const home = join(scratch, 'home');
  const fleetHome = join(scratch, 'fleet');
  const fleetSock = join(fleetHome, 'fleet.sock');
  const work = join(scratch, 'work');
  const gateway = {address: fleetSock, token: await admin(fleetHome)};
  const env = scratchEnv(scratch, gateway);
  const model = await ScriptedModel.start(
    scenario.steps,
    scenario.final,
    join(out, 'requests'),
    scenario.runs,
  );
  let dsh: ChildProcess | undefined;
  let fleet: ChildProcess | undefined;
  const started: ChildProcess[] = [];
  let released = false;
  try {
    gatewayConfig(scratch, model.port);
    await profile(home, env, bundles);
    const fleetLog = createWriteStream(join(out, 'fleet.log'));
    fleet = startNode(
      [
        binOf('@sleepymug/fleet-gateway', 'fleet-gateway'),
        ...(IMAGE === undefined ? [] : ['--image', IMAGE]),
      ],
      fleetHome,
      env,
    );
    fleet.stderr?.pipe(fleetLog, {end: false});
    await until(() => existsSync(fleetSock) || fleet?.exitCode !== null);
    if (!existsSync(fleetSock)) {
      throw new Error(
        `fleet-trace: fleet-gateway exited; see ${join(out, 'fleet.log')}`,
      );
    }
    for (const service of scenario.services ?? []) {
      const server = startNode([binOf(service)], fleetHome, env);
      started.push(server);
      server.stderr?.pipe(fleetLog, {end: false});
    }
    dsh = startDsh(home, env);
    const exited = new Promise<never>((_, reject) => {
      dsh?.once('exit', (code, signal) => {
        reject(
          new Error(
            `fleet-trace: dsh exited (${signal ?? `exit ${String(code)}`}); see ${join(out, 'dsh.log')}`,
          ),
        );
      });
    });
    exited.catch(() => {});
    const interrupted = new Promise<never>((_, reject) => {
      if (signal?.aborted === true) {
        reject(new Error('fleet-trace: interrupted'));
      }
      signal?.addEventListener(
        'abort',
        () => {
          reject(new Error('fleet-trace: interrupted'));
        },
        {once: true},
      );
    });
    interrupted.catch(() => {});
    const log = createWriteStream(join(out, 'dsh.log'));
    dsh.stdout?.pipe(log, {end: false});
    dsh.stderr?.pipe(log, {end: false});
    const running = dsh;
    // dsh is ready once the scenario's service is registered with the gateway,
    // and its driver listens.
    const isReady = async (): Promise<boolean> =>
      existsSync(driverSocket(home)) &&
      (await services(gateway)).includes(ready);
    await Promise.race([
      untilAsync(
        async () =>
          (await isReady()) ||
          running.exitCode !== null ||
          signal?.aborted === true,
      ),
      exited,
      interrupted,
    ]);
    const reached = servicesOf(gateway, work);
    const runs = createFleetAdaptor(reached);
    for (const [path, text] of Object.entries(scenario.files ?? {})) {
      mkdirSync(dirname(join(work, path)), {recursive: true});
      writeFileSync(join(work, path), text);
    }
    let result: unknown;
    if (scenario.prompt === undefined) {
      const call = scenario.call ?? {};
      // The folder of each file's path, where an `out` goes.
      const paths = Object.values(call.files ?? {}).flatMap(file =>
        typeof file === 'object' && 'mode' in file ? (file.path ?? []) : file,
      );
      for (const path of paths) {
        mkdirSync(dirname(resolve(work, path)), {recursive: true});
      }
      const client = createClient({adaptors: {fleet: runs}});
      const run = await failing(
        'start',
        scenario.taf === undefined
          ? client.start(String(scenario.agent), call, {cwd: work})
          : createTafClient({
              client,
              adaptors: {fleet: createFleetTafAdaptor(reached)},
            }).start(resolve(from, scenario.taf), call, {cwd: work}),
      );
      // Its id, `fleet:<service>/<session>`, names its session last.
      const id = run.id.slice(run.id.lastIndexOf('/') + 1);
      model.prompt = promptOf(home, id).trim();
      // The run is released with the others, once its caller's folder is kept.
      const ended = await Promise.race([
        failing('finish', run.finish()),
        exited,
        interrupted,
      ]);
      if (!ended.ok) {
        process.stderr.write(
          `fleet-trace: the run failed: ${String(ended.failure)}\n`,
        );
      }
      result = ended;
    } else {
      model.prompt = String(scenario.prompt).trim();
      result = await Promise.race([
        failing(
          'session',
          drive(driverSocket(home), {
            project: work,
            prompt: String(scenario.prompt),
          }),
        ),
        exited,
        interrupted,
      ]);
    }
    // How it ended, and the caller's folder with what it gave back.
    writeFileSync(
      join(out, 'result.json'),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    cpSync(work, join(out, 'work'), {recursive: true, verbatimSymlinks: true});
    await releaseRuns(gateway, runs);
    released = true;
  } finally {
    if (!released && dsh?.exitCode === null) {
      await releaseRuns(gateway, createFleetAdaptor(servicesOf(gateway))).catch(
        () => {},
      );
    }
    if (dsh !== undefined) await stop(dsh);
    if (fleet?.exitCode === null) await removeBoxes(gateway).catch(() => {});
    for (const server of started) {
      await stop(server);
    }
    if (fleet !== undefined) await stop(fleet);
    await model.close();
    rmSync(scratch, {recursive: true, force: true});
  }
  const last = model.requests.filter(found => found.run).at(-1);
  if (last === undefined && scenario.prompt === undefined) {
    // Its TAF's init did the run, so it has how it ended and what it gave back
    // alone.
    process.stderr.write(
      "fleet-trace: the run made no request of the model, as when its TAF's init does the run\n",
    );
    return;
  }
  if (last === undefined) {
    throw new Error(
      "fleet-trace: the model had no request of the scenario's conversation",
    );
  }
  render(
    JSON.parse(readFileSync(last.file, 'utf8')) as Parameters<typeof render>[0],
    out,
  );
}

/**
 * The scripted model, as the scratch gateway's custom provider `mock`, in its
 * config file, which {@link scratchEnv} names: an OpenAI-compatible endpoint,
 * whose key is its own, the public credential, so that the admin's calls use
 * it.
 */
function gatewayConfig(scratch: string, port: number): void {
  writeFileSync(
    gatewayConfigFile(scratch),
    [
      'providers:',
      `  ${MODEL.provider}:`,
      '    api: openai-completions',
      `    baseUrl: http://127.0.0.1:${String(port)}/v1`,
      '    apiKey: scripted',
      `    models: [{ id: ${MODEL.id}, name: Mock, contextWindow: 200000, input: [text, image] }]`,
      '',
    ].join('\n'),
  );
}

/** The scratch gateway's config file, in the scratch folder. */
function gatewayConfigFile(scratch: string): string {
  return join(scratch, 'fleet-gateway.yaml');
}

/**
 * The profile of a scratch dsh home, `fleet`: dsh's base and web bundles,
 * as dsh's own `web` profile has them, then fleet-trace's dsh-tau and the
 * harnesses' bundles in the folders `bundles`, linked; the driver, on its
 * socket in the home; and dsh's default model the scripted one, through
 * dsh-tau's route `fleet`, so that every session is on it, a run's and the
 * session a prompt is given; installed with dsh's own `plugin`, in `env`.
 */
async function profile(
  home: string,
  env: NodeJS.ProcessEnv,
  bundles: string[],
): Promise<void> {
  const dir = join(home, 'profiles', 'fleet');
  mkdirSync(dir, {recursive: true});
  const packages = Object.fromEntries(
    [packageDir('@sleepymug/dsh-tau'), ...bundles].map(path => [
      packageName(path),
      path,
    ]),
  );
  const trace = TRACE;
  const manifest = {
    name: 'dsh-profile-fleet',
    private: true,
    dependencies: Object.fromEntries(
      [...Object.entries(packages), [packageName(trace), trace]].map(
        ([name, path]) => [name, `link:${path}`],
      ),
    ),
    dsh: {
      profile: {
        bundles: [
          '@deepseek-ai/dsh-base',
          '@deepseek-ai/dsh-web-app',
          ...Object.keys(packages),
        ],
      },
    },
  };
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  writeFileSync(join(dir, 'cordis.yml'), '[]\n');
  writeFileSync(
    join(dir, 'cordis.patch.yml'),
    [
      '- id: agent-default-model',
      '  name: "@deepseek-ai/dsh-agent-default-model"',
      `  config: { provider: fleet, model: ${MODEL.provider}/${MODEL.id} }`,
      '- insert:',
      '    - id: fleet-trace-driver',
      '      name: "@sleepymug/fleet-trace/driver"',
      `      config: { socket: ${JSON.stringify(driverSocket(home))} }`,
      '',
    ].join('\n'),
  );
  await promisify(execFile)(
    process.execPath,
    [DSH, 'plugin', '--profile', 'fleet', 'install'],
    {cwd: home, env: {...env, DSH_HOME: home}},
  );
}

/** The name in the package.json of the package at `path`. */
function packageName(path: string): string {
  return (
    JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) as {
      name: string;
    }
  ).name;
}

/**
 * Add the scratch gateway's admin, {@link ADMIN}, to the users' file in its
 * home, `users.json`, as the gateway finds it, and make a token of its.
 * @return the token.
 */
async function admin(fleetHome: string): Promise<string> {
  const users = new FileUsers(join(fleetHome, 'users.json'));
  await users.setUser(ADMIN, true);
  return await users.createToken(ADMIN, 'fleet-trace');
}

/**
 * What tau's fleet adaptors reach the scratch gateway's services by, as its
 * admin, in the caller's folder `project`, if any.
 */
function servicesOf(
  {address, token}: ScratchGateway,
  project?: string,
): FleetOptions {
  return {
    ...(project === undefined ? {} : {project}),
    transport: service =>
      serviceTransport(service, {FLEET_ADDRESS: address, FLEET_TOKEN: token}),
  };
}

/**
 * The environment of the programs fleet-trace starts: its own, but for fleet's
 * variables, as a token, a config file or a socket of the developer's, which
 * the scratch gateway and its clients take none of: their config files are in
 * the scratch folder, the clients' none, the gateway's the scripted model's
 * ({@link gatewayConfig}), and the clients reach the gateway at its address,
 * as its admin, with the admin's token.
 */
function scratchEnv(
  scratch: string,
  {address, token}: ScratchGateway,
): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !name.startsWith('FLEET_'),
      ),
    ),
    FLEET_ADDRESS: address,
    FLEET_TOKEN: token,
    FLEET_CONFIG: join(scratch, 'fleet.yaml'),
    FLEET_GATEWAY_CONFIG: gatewayConfigFile(scratch),
  };
}

/**
 * The dsh fleet-trace is installed with, in a process group of its own, in
 * `env`, on the scratch gateway.
 */
function startDsh(home: string, env: NodeJS.ProcessEnv): ChildProcess {
  return spawn(
    process.execPath,
    [DSH, '--profile', 'fleet', '--no-open', '--port', '0'],
    {
      cwd: home,
      env: {...env, DSH_HOME: home},
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
}

/**
 * A program, on this Node, in a process group of its own, in `env`, with the
 * fleet home given.
 */
function startNode(
  argv: string[],
  fleetHome: string,
  env: NodeJS.ProcessEnv,
): ChildProcess {
  return spawn(process.execPath, argv, {
    cwd: dirname(fleetHome),
    env: {...env, FLEET_HOME: fleetHome},
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

/** Remove every box of the scratch gateway, whatever a run left. */
async function removeBoxes(gateway: ScratchGateway): Promise<void> {
  const client = await Fleet.connect(gateway);
  try {
    for (const box of await client.list()) {
      await client
        .box(box.id)
        .remove()
        .catch(() => {});
    }
  } finally {
    await client.close();
  }
}

async function stop(dsh: ChildProcess): Promise<void> {
  if (
    dsh.exitCode !== null ||
    dsh.signalCode !== null ||
    dsh.pid === undefined
  ) {
    return;
  }
  const exit = new Promise(resolve => {
    dsh.once('exit', resolve);
  });
  process.kill(-dsh.pid, 'SIGTERM');
  await exit;
}

/** Where the driver listens, in a dsh home. */
function driverSocket(home: string): string {
  return join(home, 'fleet-trace.sock');
}

/**
 * Have the driver make a session, give it a prompt, and wait until its agent is
 * done.
 */
function drive(socket: string, request: Request): Promise<Settled> {
  return new Promise((resolve, reject) => {
    const connection = createConnection(socket);
    let text = '';
    connection.setEncoding('utf8');
    connection.on('connect', () => {
      connection.write(`${JSON.stringify(request)}\n`);
    });
    connection.on('data', (chunk: string) => {
      text += chunk;
    });
    connection.on('error', reject);
    connection.on('end', () => {
      try {
        const reply = JSON.parse(text) as {ok?: Settled; error?: string};
        if (reply.ok === undefined) {
          reject(new Error(reply.error ?? 'the driver gave no answer'));
        } else {
          resolve(reply.ok);
        }
      } catch {
        reject(new Error("the driver's answer is not JSON"));
      }
    });
  });
}

/**
 * Release every run, each with the runs it started: each run's box says
 * its session, the service whose run it is, and the run that started it, in
 * its labels; through the gateway's `tau`, which knows it by the service.
 */
async function releaseRuns(
  gateway: ScratchGateway,
  runs: Adaptor,
): Promise<void> {
  const client = await Fleet.connect(gateway);
  try {
    const sessions = (await client.list()).flatMap(({labels}) => {
      const id = labels[LABELS.session];
      const service = labels[LABELS.service];
      return id === undefined || service === undefined
        ? []
        : [{id, service, parent: labels[LABELS.parent]}];
    });
    const known = new Set(sessions.map(session => session.id));
    for (const {id, service, parent} of sessions) {
      if (parent === undefined || !known.has(parent)) {
        await failing('release', runs.release(`${service}/${id}`));
      }
    }
  } finally {
    await client.close();
  }
}

/**
 * The names of the services the scratch gateway has registered now; none if it
 * does not answer.
 */
async function services(gateway: ScratchGateway): Promise<string[]> {
  try {
    const client = await Fleet.connect(gateway);
    try {
      return (await client.serviceList()).map(service => service.name);
    } finally {
      await client.close();
    }
  } catch {
    return [];
  }
}

/** A run's prompt, as dsh-tau's registry in the dsh home has it. */
function promptOf(home: string, sessionId: string): string {
  return String(
    (
      JSON.parse(
        readFileSync(
          join(tauPaths(home, 'fleet-trace').runs, `${sessionId}.json`),
          'utf8',
        ),
      ) as {prompt?: unknown}
    ).prompt,
  );
}

/** What an op gives, its failure named. */
async function failing<T>(op: string, answer: Promise<T>): Promise<T> {
  return await answer.catch((error: unknown) => {
    throw new Error(
      `fleet-trace: ${op} failed: ${error instanceof Error ? error.message : String(error)}`,
      {cause: error},
    );
  });
}

/** Once `found` holds, checking every 200 ms. */
async function until(found: () => boolean): Promise<void> {
  while (!found()) {
    await delay(200);
  }
}

/** Once `found` holds, checking every 200 ms. */
async function untilAsync(found: () => Promise<boolean>): Promise<void> {
  while (!(await found())) {
    await delay(200);
  }
}
