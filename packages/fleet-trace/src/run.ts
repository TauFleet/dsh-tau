/**
 * One run of a scenario on a scratch gateway and dsh: a fleet home of its
 * own in a temporary folder, `fleet-gateway` on it, with the notes service
 * registered, each of the fleet fleet-trace is installed with; a dsh home of
 * its own, whose profile links the dsh-tau fleet-trace is installed with, and
 * fleet-trace's driver (./driver.ts), and routes the model to the scripted
 * one (./model.ts); dsh itself, fleet-trace's, started on a free port;
 * there, a run of the tau, through the gateway's tau service, which dsh-tau
 * serves, as `tau run --adaptor fleet` does it on the host, or a session
 * given a prompt, as the web UI makes one, through the driver's; and, once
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
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import {createConnection} from 'node:net';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {type Call, createClient, type WireAdaptor} from '@sleepymug/tau';
import {serviceTransport} from '@sleepymug/fleet-service-client';
import {createRpcAdaptor, FLEET_SERVICE} from '@sleepymug/tau/rpc';
import {tauPaths} from '@sleepymug/dsh-tau/paths';
import {Fleet} from '@sleepymug/fleet';
import {FileUsers} from '@sleepymug/fleet-gateway/gateway';
import type {Request, Settled} from './driver.ts';
import {ScriptedModel, type Script, type Step} from './model.ts';
import {render} from './render.ts';
import {
  copyBundleFiles,
  createPrivateLog,
  expandFixture,
  prepareOutput,
  type ExternalBundle,
} from './scenario.ts';

/**
 * A scenario file: the tau and its call, or a session's prompt; the caller's
 * files; and what the model does.
 */
export interface Scenario {
  /**
   * The tau's directory, relative to the scenario file; or, in its place,
   * `prompt`.
   */
  tau?: string;
  /**
   * A prompt, given to a session as the web UI makes one, in the caller's
   * folder, in place of a run of a tau.
   */
  prompt?: string;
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
  /** Original external bundles staged without source mutations. */
  bundles?: ExternalBundle[];
  /** Explicit resources copied at their staged absolute paths. */
  resourceRoots?: string[];
  /** Required evidence beyond a canned final answer. */
  assertions?: {
    files?: Record<string, string>;
    requests?: string[];
    boxes?: number;
  };
}

/** fleet-trace's own package. */
const TRACE = fileURLToPath(new URL('../', import.meta.url));

/** Where the package `name` is installed, as fleet-trace finds it. */
function packageDir(name: string): string {
  return dirname(
    createRequire(import.meta.url).resolve(`${name}/package.json`),
  );
}

/** The program of the command `command` of the package `name`. */
function binOf(name: string, command: string): string {
  const dir = packageDir(name);
  const {bin} = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    bin: Record<string, string>;
  };
  return join(dir, bin[command] as string);
}

/** dsh's command, as fleet-trace is installed with it. */
const DSH = binOf('@deepseek-ai/dsh', 'dsh');

/** The image the boxes run: $FLEET_TRACE_IMAGE, or the gateway's default. */
const IMAGE = process.env.FLEET_TRACE_IMAGE;

/** The scratch gateway's one user, an admin, as whom its clients call. */
const ADMIN = 'fleet-trace';

/** Where the scratch gateway is, and the admin's token its clients say. */
interface ScratchGateway {
  address: string;
  token: string;
}

/**
 * Run a scenario with private evidence in a fresh or empty directory.
 * @param signal - interrupts the run, which then cleans up as it does when it
 *     ends.
 */
export async function runScenario(
  scenarioFile: string,
  out: string,
  signal?: AbortSignal,
): Promise<void> {
  let scenario = JSON.parse(readFileSync(scenarioFile, 'utf8')) as Scenario;
  if ((scenario.tau === undefined) === (scenario.prompt === undefined)) {
    throw new Error(
      'fleet-trace: a scenario has a tau, with its call, or a prompt',
    );
  }
  prepareOutput(out, [
    scenarioFile,
    ...(scenario.tau === undefined
      ? []
      : [resolve(dirname(scenarioFile), scenario.tau)]),
    ...(scenario.bundles ?? []).map(bundle =>
      resolve(dirname(scenarioFile), expandFixture(bundle.path)),
    ),
  ]);
  mkdirSync(join(out, 'requests'), {recursive: true});
  const scratch = mkdtempSync(join(tmpdir(), 'fleet-trace-'));
  chmodSync(scratch, 0o700);
  const home = join(scratch, 'home');
  const fleetHome = join(scratch, 'fleet');
  const fleetSock = join(fleetHome, 'fleet.sock');
  const work = join(scratch, 'work');
  const gateway = {address: fleetSock, token: await admin(fleetHome)};
  const env = scratchEnv(scratch, gateway);
  let external: Record<string, string>;
  try {
    external = stageBundles(
      scenario.bundles ?? [],
      dirname(scenarioFile),
      scratch,
    );
    scenario = expandFixture(scenario, external);
  } catch (error) {
    // Remove only this exact private mkdtemp allocation.
    rmSync(scratch, {recursive: true, force: true});
    throw error;
  }
  const model = await ScriptedModel.start(
    scenario.steps,
    scenario.final,
    join(out, 'requests'),
    scenario.runs,
  );
  let dsh: ChildProcess | undefined;
  let fleet: ChildProcess | undefined;
  let notes: ChildProcess | undefined;
  let released = false;
  try {
    await profile(home, model.port, env, external, scenario.resourceRoots);
    const fleetLog = createPrivateLog(join(out, 'fleet.log'));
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
    notes = startNode(
      [binOf('@sleepymug/fleet-notes', 'fleet-notes')],
      fleetHome,
      env,
    );
    notes.stderr?.pipe(fleetLog, {end: false});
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
    const log = createPrivateLog(join(out, 'dsh.log'));
    dsh.stdout?.pipe(log, {end: false});
    dsh.stderr?.pipe(log, {end: false});
    const running = dsh;
    // dsh is ready once its tau service is registered with the gateway, and its
    // driver listens.
    const ready = async (): Promise<boolean> =>
      existsSync(driverSocket(home)) &&
      (await services(gateway)).includes('tau');
    await Promise.race([
      untilAsync(
        async () =>
          (await ready()) ||
          running.exitCode !== null ||
          signal?.aborted === true,
      ),
      exited,
      interrupted,
    ]);
    const runs = createRpcAdaptor({
      transport: transportOf(gateway),
      project: work,
    });
    for (const [path, text] of Object.entries(scenario.files ?? {})) {
      const target = resolve(work, path);
      if (!target.startsWith(`${work}/`)) {
        throw new Error('initial file escapes work');
      }
      mkdirSync(dirname(target), {recursive: true});
      writeFileSync(target, text);
    }
    let result: unknown;
    if (scenario.tau !== undefined) {
      const call = scenario.call ?? {};
      // The folder of each file's path, where an `out` goes.
      const paths = Object.values(call.files ?? {}).flatMap(file =>
        typeof file === 'object' && 'path' in file ? file.path : file,
      );
      for (const path of paths) {
        mkdirSync(dirname(resolve(work, path)), {recursive: true});
      }
      const client = createClient({adaptors: {rpc: runs}});
      const run = await failing(
        'start',
        client.start(resolve(dirname(scenarioFile), scenario.tau), call, {
          cwd: work,
        }),
      );
      const id = run.id.slice('rpc:'.length);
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
    if (model.errors.length !== 0) {
      throw new Error(`scripted model failed: ${model.errors.join('; ')}`);
    }
    if (scenario.assertions !== undefined) {
      const observation = await Fleet.connect(gateway);
      let boxIds: string[];
      try {
        boxIds = (await observation.list()).map(box => box.id);
      } finally {
        await observation.close();
      }
      writeFileSync(join(out, 'boxes.json'), JSON.stringify({boxIds}, null, 2));
      if (
        scenario.assertions.boxes !== undefined &&
        boxIds.length !== scenario.assertions.boxes
      ) {
        throw new Error('scenario live-box count assertion failed');
      }
      if ((result as {ok?: boolean}).ok !== true) {
        throw new Error('asserted TAU scenario did not succeed');
      }
      for (const [path, pattern] of Object.entries(
        scenario.assertions.files ?? {},
      )) {
        const target = resolve(work, path);
        if (!target.startsWith(`${work}/`)) {
          throw new Error(`assertion file escapes work: ${path}`);
        }
        if (!new RegExp(pattern, 'u').test(readFileSync(target, 'utf8'))) {
          throw new Error(`scenario file assertion failed: ${path}`);
        }
      }
      const requests = model.requests
        .map(request => readFileSync(request.file, 'utf8'))
        .join('\n');
      for (const pattern of scenario.assertions.requests ?? []) {
        if (!new RegExp(pattern, 'u').test(requests)) {
          throw new Error(`scenario request assertion failed: ${pattern}`);
        }
      }
    }
    await releaseRuns(gateway, runs);
    released = true;
  } finally {
    if (!released && dsh?.exitCode === null) {
      await releaseRuns(
        gateway,
        createRpcAdaptor({transport: transportOf(gateway)}),
      ).catch(() => {});
    }
    if (dsh !== undefined) await stop(dsh);
    if (fleet?.exitCode === null) await removeBoxes(gateway).catch(() => {});
    if (notes !== undefined) await stop(notes);
    if (fleet !== undefined) await stop(fleet);
    await model.close();
    rmSync(scratch, {recursive: true, force: true});
  }
  const last = model.requests.filter(found => found.run).at(-1);
  if (last === undefined && scenario.tau !== undefined) {
    // Its tau's init did the run, so it has how it ended and what it gave back
    // alone.
    process.stderr.write(
      "fleet-trace: the run made no request of the model, as when its tau's init does the run\n",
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
 * The profile of a scratch dsh home, `fleet`: dsh's base and web bundles,
 * as dsh's own `web` profile has them, then fleet-trace's dsh-tau, linked;
 * the driver, on its socket in the home; and the model routed to the
 * scripted one, installed with dsh's own `plugin`, in `env`.
 */
async function profile(
  home: string,
  port: number,
  env: NodeJS.ProcessEnv,
  external: Record<string, string> = {},
  resourceRoots: string[] = [],
): Promise<void> {
  const dir = join(home, 'profiles', 'fleet');
  mkdirSync(dir, {recursive: true});
  const packages = {
    ...external,
    '@sleepymug/dsh-tau': packageDir('@sleepymug/dsh-tau'),
  };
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
      '- id: tau-runs',
      `  config: { dshHome: ${JSON.stringify(home)}, resourceRoots: ${JSON.stringify(resourceRoots)} }`,
      '- id: agent-default-model',
      '  name: "@deepseek-ai/dsh-agent-default-model"',
      '  config: { provider: mock, model: mock-model }',
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      mock:',
      '        apiKeyEnv: FLEET_TRACE_KEY',
      '        api: openai-completions',
      `        baseURL: http://127.0.0.1:${String(port)}/v1`,
      '        models: [{ id: mock-model, name: Mock, contextWindow: 200000, input: [text, image] }]',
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
  // A package-manager operation must not silently move the adapter onto rc5 or
  // a second DSH singleton. Resolve from the actual staged import location.
  for (const target of Object.values(external)) {
    const pins = JSON.parse(
      readFileSync(join(target, '.fleet-trace-pins.json'), 'utf8'),
    ) as Record<string, string>;
    const imported = createRequire(join(target, 'package.json'));
    for (const [module, manifest] of Object.entries(pins)) {
      if (imported.resolve(`${module}/package.json`) !== manifest) {
        throw new Error(
          `staged plugin import drifted after install: ${module}`,
        );
      }
    }
  }
}

/** Stage original bundle bytes and pin selected imports to this DSH. */
function stageBundles(
  bundles: readonly ExternalBundle[],
  base: string,
  scratch: string,
): Record<string, string> {
  const result: Record<string, string> = {};
  const locked = createRequire(DSH);
  const dshVersion = (
    JSON.parse(
      readFileSync(
        join(packageDir('@deepseek-ai/dsh'), 'package.json'),
        'utf8',
      ),
    ) as {version: string}
  ).version;
  for (const [i, bundle] of bundles.entries()) {
    const source = resolve(base, expandFixture(bundle.path));
    const name = packageName(source);
    if (name === '@sleepymug/dsh-tau' || Object.hasOwn(result, name)) {
      throw new Error(`duplicate or reserved external bundle: ${name}`);
    }
    const target = join(scratch, 'bundles', String(i));
    copyBundleFiles(source, target, bundle.files);
    const pins: Record<string, string> = {};
    for (const module of bundle.modules ?? []) {
      if (
        !/^(?:@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/u.test(module)
      ) {
        throw new Error(`invalid pinned module name: ${module}`);
      }
      const manifest = locked.resolve(`${module}/package.json`);
      const actual = JSON.parse(readFileSync(manifest, 'utf8')) as {
        version: string;
      };
      if (
        module.startsWith('@deepseek-ai/dsh-') &&
        actual.version !== dshVersion
      ) {
        throw new Error(
          `external bundle dependency is not locked DSH ${dshVersion}: ${module}`,
        );
      }
      const destination = join(target, 'node_modules', module);
      mkdirSync(dirname(destination), {recursive: true});
      symlinkSync(dirname(manifest), destination, 'dir');
      pins[module] = manifest;
    }
    writeFileSync(
      join(target, '.fleet-trace-pins.json'),
      JSON.stringify(pins),
      {mode: 0o600},
    );
    result[name] = target;
  }
  return result;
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
  await users.setUser(ADMIN, 'admin');
  return await users.createToken(ADMIN, 'fleet-trace');
}

/** A transport to the scratch gateway's tau service, as its admin. */
function transportOf({address, token}: ScratchGateway) {
  return serviceTransport(FLEET_SERVICE, {
    FLEET_ADDRESS: address,
    FLEET_TOKEN: token,
  });
}

/**
 * The environment of the programs fleet-trace starts: its own, but for fleet's
 * variables, as a token, a config file or a socket of the developer's, which
 * the scratch gateway and its clients take none of: their config files are
 * none there, in the scratch folder, and the clients reach the gateway at
 * its address, as its admin, with the admin's token.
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
    FLEET_GATEWAY_CONFIG: join(scratch, 'fleet-gateway.yaml'),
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
      env: {...env, DSH_HOME: home, FLEET_TRACE_KEY: 'scripted'},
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
 * its session, and the run that started it, in its labels.
 */
async function releaseRuns(
  gateway: ScratchGateway,
  runs: WireAdaptor,
): Promise<void> {
  const client = await Fleet.connect(gateway);
  try {
    const sessions = (await client.list()).flatMap(({labels}) =>
      labels['dsh.session'] === undefined
        ? []
        : [{id: labels['dsh.session'], parent: labels['tau.parent']}],
    );
    const known = new Set(sessions.map(session => session.id));
    for (const {id, parent} of sessions) {
      if (parent === undefined || !known.has(parent)) {
        await failing('release', runs.release(id));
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
