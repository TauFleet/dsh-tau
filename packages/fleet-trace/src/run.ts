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
  type WriteStream,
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
  type Result,
  type TauClient,
  type TauRun,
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
import {messageOf} from './error.ts';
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
  const program = command === undefined ? onlyOf(commands) : commands[command];
  if (program === undefined) {
    const lack =
      command === undefined ? 'not one command' : `no command ${command}`;
    throw new Error(`fleet-trace: ${name} has ${lack}`);
  }
  return join(dir, program);
}

/** The program of a package's one command; undefined if it has not one. */
function onlyOf(commands: Record<string, string>): string | undefined {
  const programs = Object.values(commands);
  return programs.length === 1 ? programs[0] : undefined;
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

/** The scratch gateway's and dsh's homes, and what their programs run in. */
interface Scratch {
  /** The temporary folder that holds the others. */
  dir: string;
  /** The dsh home. */
  home: string;
  fleetHome: string;
  /** The caller's folder. */
  work: string;
  gateway: ScratchGateway;
  env: NodeJS.ProcessEnv;
}

/** A scenario to run, as its file has it. */
interface Plan {
  scenario: Scenario;
  /** The scenario file's folder, which its paths are relative to. */
  from: string;
  /** The folders of the harnesses' bundles. */
  bundles: string[];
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
  const plan = planOf(scenarioFile);
  rmSync(out, {recursive: true, force: true});
  mkdirSync(join(out, 'requests'), {recursive: true});
  const dir = mkdtempSync(join(tmpdir(), 'fleet-trace-'));
  let model: ScriptedModel;
  try {
    model = await runIn(dir, plan, out, signal);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
  renderLast(plan.scenario, model, out);
}

/**
 * Run a scenario in the scratch folder `dir`, stopping what it started.
 * @returns the model, with what it was sent.
 */
async function runIn(
  dir: string,
  plan: Plan,
  out: string,
  signal: AbortSignal | undefined,
): Promise<ScriptedModel> {
  const scratch = await makeScratch(dir);
  const {steps, final, runs} = plan.scenario;
  const model = await ScriptedModel.start(
    steps,
    final,
    join(out, 'requests'),
    runs,
  );
  const run = new ScenarioRun(plan, out, scratch, model, signal);
  try {
    await run.start();
    await run.play();
  } finally {
    await run.cleanUp();
  }
  return model;
}

/** The scenario of a file, which has one of an agent, a TAF and a prompt. */
function planOf(scenarioFile: string): Plan {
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
  return {scenario, from, bundles};
}

/** Lay the scratch folder `dir` out, its gateway's admin added. */
async function makeScratch(dir: string): Promise<Scratch> {
  const fleetHome = join(dir, 'fleet');
  const token = await admin(fleetHome);
  const gateway = {address: join(fleetHome, 'fleet.sock'), token};
  return {
    dir,
    home: join(dir, 'home'),
    fleetHome,
    work: join(dir, 'work'),
    gateway,
    env: scratchEnv(dir, gateway),
  };
}

/**
 * One run of a scenario, in its scratch folder: the programs it started, which
 * its clean-up stops, however far it got.
 */
class ScenarioRun {
  private fleet: ChildProcess | undefined;
  private readonly servers: ChildProcess[] = [];
  private dsh: ChildProcess | undefined;
  /** What fails as dsh exits, and as the run is interrupted. */
  private ends: Array<Promise<never>> = [];
  /** Whether the scenario's runs were released. */
  private released = false;
  /**
   * Aborts as the clean-up starts: what still waits, for dsh or for a run,
   * which is asked for again while the gateway is gone, would wait for good.
   */
  private readonly over = new AbortController();

  constructor(
    private readonly plan: Plan,
    private readonly out: string,
    private readonly scratch: Scratch,
    private readonly model: ScriptedModel,
    private readonly signal: AbortSignal | undefined,
  ) {}

  /** Start the gateway, the scenario's services, and dsh, until it is ready. */
  async start(): Promise<void> {
    const {dir, home, env} = this.scratch;
    gatewayConfig(dir, this.model.port);
    await profile(home, env, this.plan.bundles);
    const log = createWriteStream(join(this.out, 'fleet.log'));
    await this.startGateway(log);
    this.startServices(log);
    this.startDsh();
    await this.untilReady();
  }

  /** Run the agent or the TAF, or prompt the session, and keep how it ended. */
  async play(): Promise<void> {
    const {gateway, work} = this.scratch;
    const {files, prompt} = this.plan.scenario;
    const reached = servicesOf(gateway, work);
    const runs = createFleetAdaptor(reached);
    mkdirSync(work, {recursive: true});
    for (const [path, text] of Object.entries(files ?? {})) {
      mkdirSync(dirname(join(work, path)), {recursive: true});
      writeFileSync(join(work, path), text);
    }
    const result =
      prompt === undefined
        ? await this.callAgent(reached, runs)
        : await this.promptSession(String(prompt));
    // How it ended, and the caller's folder with what it gave back.
    writeFileSync(
      join(this.out, 'result.json'),
      `${JSON.stringify(result, null, 2)}\n`,
    );
    cpSync(work, join(this.out, 'work'), {
      recursive: true,
      verbatimSymlinks: true,
    });
    await releaseRuns(gateway, runs);
    this.released = true;
  }

  /**
   * Release the runs, if they were not, and remove every box, while what does
   * it runs; then stop what was started.
   */
  async cleanUp(): Promise<void> {
    this.over.abort();
    const {gateway} = this.scratch;
    if (!this.released && this.dsh?.exitCode === null) {
      const runs = createFleetAdaptor(servicesOf(gateway));
      await releaseRuns(gateway, runs).catch(() => {});
    }
    if (this.dsh !== undefined) await stop(this.dsh);
    if (this.fleet?.exitCode === null) {
      await removeBoxes(gateway).catch(() => {});
    }
    for (const server of this.servers) {
      await stop(server);
    }
    if (this.fleet !== undefined) await stop(this.fleet);
    await this.model.close();
  }

  /** Start the gateway, until it listens. */
  private async startGateway(log: WriteStream): Promise<void> {
    const {fleetHome, gateway, env} = this.scratch;
    const argv = [binOf('@sleepymug/fleet-gateway', 'fleet-gateway')];
    if (IMAGE !== undefined) argv.push('--image', IMAGE);
    const fleet = startNode(argv, fleetHome, env);
    this.fleet = fleet;
    fleet.stderr?.pipe(log, {end: false});
    await until(() => existsSync(gateway.address) || fleet.exitCode !== null);
    if (!existsSync(gateway.address)) {
      throw new Error(
        `fleet-trace: fleet-gateway exited; see ${join(this.out, 'fleet.log')}`,
      );
    }
  }

  private startServices(log: WriteStream): void {
    const {fleetHome, env} = this.scratch;
    for (const service of this.plan.scenario.services ?? []) {
      const server = startNode([binOf(service)], fleetHome, env);
      this.servers.push(server);
      server.stderr?.pipe(log, {end: false});
    }
  }

  private startDsh(): void {
    const {home, env} = this.scratch;
    const logFile = join(this.out, 'dsh.log');
    const dsh = startDsh(home, env);
    this.dsh = dsh;
    this.ends = [failsOnExit(dsh, logFile), failsOnAbort(this.signal)];
    const log = createWriteStream(logFile);
    dsh.stdout?.pipe(log, {end: false});
    dsh.stderr?.pipe(log, {end: false});
  }

  /**
   * dsh is ready once the scenario's service is registered with the gateway,
   * and its driver listens.
   */
  private async untilReady(): Promise<void> {
    const {home, gateway} = this.scratch;
    const ready = this.plan.scenario.service ?? FLEET_TAF_SERVICE;
    const isReady = async (): Promise<boolean> => {
      if (!existsSync(driverSocket(home))) return false;
      const registered = await services(gateway);
      return registered.includes(ready);
    };
    await this.orEnd(
      untilAsync(async () => this.over.signal.aborted || (await isReady())),
    );
  }

  /** What `work` gives, unless dsh exits or the run is interrupted first. */
  private async orEnd<T>(work: Promise<T>): Promise<T> {
    return await Promise.race([work, ...this.ends]);
  }

  /** Run the scenario's agent, or its TAF, with its call. */
  private async callAgent(
    reached: FleetOptions,
    runs: Adaptor,
  ): Promise<Result> {
    const {home, work} = this.scratch;
    const {agent, taf, call = {}} = this.plan.scenario;
    // The folder of each file's path, where an `out` goes.
    for (const path of pathsOf(call)) {
      mkdirSync(dirname(resolve(work, path)), {recursive: true});
    }
    const client = createClient({adaptors: {fleet: runs}});
    const starting =
      taf === undefined
        ? client.start(String(agent), call, {cwd: work})
        : startTaf(client, reached, resolve(this.plan.from, taf), call, work);
    const run = await failing('start', starting);
    // Its id, `fleet:<service>/<session>`, names its session last.
    const id = run.id.slice(run.id.lastIndexOf('/') + 1);
    this.model.prompt = promptOf(home, id).trim();
    // The run is released with the others, once its caller's folder is kept.
    const {signal} = this.over;
    const ended = await this.orEnd(failing('finish', run.finish({signal})));
    if (!ended.ok) {
      process.stderr.write(
        `fleet-trace: the run failed: ${String(ended.failure)}\n`,
      );
    }
    return ended;
  }

  /** Give `prompt` to a session, as the web UI makes one. */
  private async promptSession(prompt: string): Promise<Settled> {
    const {home, work} = this.scratch;
    this.model.prompt = prompt.trim();
    const settling = drive(driverSocket(home), {project: work, prompt});
    return await this.orEnd(failing('session', settling));
  }
}

/** Start the TAF of the directory `taf`, through dsh-taf's service. */
function startTaf(
  client: TauClient,
  reached: FleetOptions,
  taf: string,
  call: Call,
  cwd: string,
): Promise<TauRun> {
  const adaptors = {fleet: createFleetTafAdaptor(reached)};
  return createTafClient({client, adaptors}).start(taf, call, {cwd});
}

/** The paths of a call's files. */
function pathsOf(call: Call): string[] {
  return Object.values(call.files ?? {}).flatMap(file =>
    typeof file === 'object' && 'mode' in file ? (file.path ?? []) : file,
  );
}

/** Fails as `dsh`, whose log `logFile` is, exits. */
function failsOnExit(dsh: ChildProcess, logFile: string): Promise<never> {
  const exited = new Promise<never>((_, reject) => {
    dsh.once('exit', (code, signal) => {
      const how = signal ?? `exit ${String(code)}`;
      reject(new Error(`fleet-trace: dsh exited (${how}); see ${logFile}`));
    });
  });
  exited.catch(() => {});
  return exited;
}

/** Fails as `signal`, if any, aborts. */
function failsOnAbort(signal: AbortSignal | undefined): Promise<never> {
  const interrupted = new Promise<never>((_, reject) => {
    const interrupt = (): void => {
      reject(new Error('fleet-trace: interrupted'));
    };
    if (signal?.aborted === true) interrupt();
    signal?.addEventListener('abort', interrupt, {once: true});
  });
  interrupted.catch(() => {});
  return interrupted;
}

/** Render the last request of the scenario's conversation to `out`. */
function renderLast(
  scenario: Scenario,
  model: ScriptedModel,
  out: string,
): void {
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
  const transport: FleetOptions['transport'] = service =>
    serviceTransport(service, {FLEET_ADDRESS: address, FLEET_TOKEN: token});
  return project === undefined ? {transport} : {project, transport};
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
    const boxes = await client.list();
    const sessions = boxes.flatMap(({labels}) => {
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
      const registered = await client.serviceList();
      return registered.map(service => service.name);
    } finally {
      await client.close();
    }
  } catch {
    return [];
  }
}

/** A run's prompt, as dsh-tau's registry in the dsh home has it. */
function promptOf(home: string, sessionId: string): string {
  const {runs} = tauPaths(home, 'fleet-trace');
  const kept = readFileSync(join(runs, `${sessionId}.json`), 'utf8');
  const {prompt} = JSON.parse(kept) as {prompt?: unknown};
  return String(prompt);
}

/** What an op gives, its failure named. */
async function failing<T>(op: string, answer: Promise<T>): Promise<T> {
  return await answer.catch((error: unknown) => {
    throw new Error(`fleet-trace: ${op} failed: ${messageOf(error)}`, {
      cause: error,
    });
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
