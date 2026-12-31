/**
 * A harness for dsh-tau's tests, `echo`: one agent, which takes a file of each
 * mode and a style, laid out in each run's folder as the box will have it,
 * `/echo/in`, `/echo/work`, the agent's working directory, and `/echo/out`, and
 * put in the box as one tree each time it is furnished; whose init, for a call
 * that asks for one, runs `sh -c init` in the box, an exit of 0 doing the run
 * with its stdout, any other giving the session the prompt with how it ended.
 * And a caller's call of it, packed as a client packs it, and the result put
 * at the caller's paths.
 * @module @sleepymug/dsh-tau/backend/echo.test.util
 */

import {mkdir} from 'node:fs/promises';
import {join, posix} from 'node:path';
import {create} from '@bufbuild/protobuf';
import {FileDescriptorSetSchema} from '@bufbuild/protobuf/wkt';
import {Code, ConnectError} from '@connectrpc/connect';
import {
  type Agent,
  type Call,
  type CallFile,
  type CallPaths,
  checkInputs,
  type Envelope,
  kindAt,
  type Mode,
  readAgent,
  resolveCall,
  type Targets,
} from '@sleepymug/tau/api';
import {type Admitted, admitCall} from '@sleepymug/tau/backend';
import {routes} from '@sleepymug/tau/rpc';
import {packCall, unpackCall} from '@sleepymug/tau/wire-tar';
import {SpawnRequestSchema} from '@sleepymug/fleet-protocol/box';
import {packTree} from '@sleepymug/fleet-protocol/pack';
import type {Admission, Harness, RunFolder, Start} from '../harness.ts';
import {streamOf} from '../util/stream.ts';

/** The agent: a file of each mode, and a style, and an init, if asked. */
export const AGENT: Agent = readAgent({
  name: 'echo',
  description: 'Adds notes to pages.',
  files: {
    notes: {kind: 'file', mode: 'in', description: 'What to add.'},
    site: {kind: 'dir', mode: 'replace', description: 'The pages.'},
    report: {kind: 'file', mode: 'out', description: 'What changed.'},
    pages: {kind: 'dir', mode: 'out', description: 'New pages.'},
  },
  args: {
    type: 'object',
    properties: {style: {type: 'string'}, init: {type: 'boolean'}},
    required: ['style'],
  },
});

/** Where a file of each mode is in the box. */
export const FOLDERS: {readonly [M in Mode]: string} = {
  in: '/echo/in',
  replace: '/echo/work',
  out: '/echo/out',
};

/** The prompt of a run of the fixture's call. */
export const PROMPT =
  'Add /echo/in/notes.md to /echo/work/site in a terse style, then write /echo/out/report.md and fill /echo/out/pages.';

/** What the harness's own part of a run's plan is. */
export interface EchoPlan {
  style: string;
}

/** The test harness, and the boxes it furnished, in order. */
export type EchoHarness = Harness<EchoPlan> & {furnished: string[]};

/**
 * The harness, served as `name`, its sessions' preset `echo-preset`, its runs'
 * boxes made with `extra` too.
 */
export function echoHarness(name = 'echo'): EchoHarness {
  const furnished: string[] = [];
  return {
    furnished,
    service: {
      name,
      description: 'Echoes.',
      schema: create(FileDescriptorSetSchema),
      services: [],
      routes: backendOf => routes(backendOf),
    },
    grant: ['extra:call'],
    preset: 'echo-preset',
    resetNotice: 'Your box is new.',
    agents: async () => [AGENT],
    describe: async agent => {
      if (agent !== AGENT.name) throw noAgent(agent);
      return AGENT;
    },
    async admit(call, start, folder) {
      if (start.agent !== AGENT.name) throw noAgent(start.agent);
      return await admitted(call, start, folder);
    },
    async furnish(run, box) {
      furnished.push(box.id);
      await box.put(packTree(join(run.folder.dir, 'layout')), '/');
    },
    async init(run, box, signal) {
      const stdout: Buffer[] = [];
      let code: number | undefined;
      for await (const {response} of box.api.spawn(
        streamOf(
          create(SpawnRequestSchema, {
            request: {
              case: 'start',
              value: {program: {argv: ['sh', '-c', 'init'], cwd: run.cwd}},
            },
          }),
        ),
        {signal},
      )) {
        if (response.case === 'stdout') {
          stdout.push(Buffer.from(response.value));
        } else if (response.case === 'exit') {
          code = response.value.code;
        }
      }
      return code === 0
        ? {next: 'done', text: Buffer.concat(stdout).toString()}
        : {next: 'prompt', prompt: `${run.prompt} (init: ${String(code)})`};
    },
  };
}

/** A call of an agent the harness has not. */
function noAgent(agent: string): ConnectError {
  return new ConnectError(`echo: no agent ${agent}`, Code.NotFound);
}

/**
 * Admit a call of the agent into the run's plan, laying the box out in the
 * run's folder, `layout/`, as the box will have it at its root.
 */
async function admitted(
  call: AsyncIterable<Uint8Array>,
  start: Start,
  folder: RunFolder,
): Promise<Admission<EchoPlan>> {
  const root = join(folder.dir, 'layout');
  const at = (path: string): string => join(root, path);
  let checked: Admitted | undefined;
  const places: {[name: string]: string} = {};
  const envelope: Envelope = await unpackCall(call, {
    place(given) {
      checked = admitCall(given, AGENT);
      for (const [name, {mode, base}] of Object.entries(
        checked.envelope.files,
      )) {
        places[name] = posix.join(FOLDERS[mode], base);
      }
      return Object.fromEntries(
        Object.entries(places).map(([name, place]) => [name, at(place)]),
      );
    },
  });
  for (const folderOfMode of Object.values(FOLDERS)) {
    await mkdir(at(folderOfMode), {recursive: true});
  }
  for (const [name, {mode, kind}] of Object.entries(envelope.files)) {
    if (mode === 'out' && kind === 'dir') {
      await mkdir(at(places[name] as string), {recursive: true});
    }
  }
  const {style, init} = (checked as Admitted).envelope.args as {
    style: string;
    init?: boolean;
  };
  return {
    run: {
      cwd: FOLDERS.replace,
      files: Object.fromEntries(
        Object.entries(envelope.files).map(([name, file]) => [
          name,
          {
            ...file,
            place: places[name] as string,
            description: AGENT.files[name]?.description ?? '',
          },
        ]),
      ),
      prompt: `Add ${String(places['notes'])} to ${String(places['site'])} in a ${style} style, then write ${String(places['report'])} and fill ${String(places['pages'])}.`,
      init: init === true,
      box: {env: {RUN: 'yes'}},
    },
    harness: {style},
  };
}

/**
 * A call of the agent, `call`, packed in `cwd`, as a client packs it: what the
 * submit says of it, the call's archive, and where the caller has its
 * outputs.
 */
export function callOf(
  call: Call,
  cwd: string,
): {
  start: {agent: string; project: string};
  archive: AsyncIterable<Uint8Array>;
  targets: Targets;
} {
  const resolved = resolveCall(AGENT, call, cwd);
  checkInputs(resolved);
  const files: Record<string, CallFile> = {};
  const inputs: Record<string, CallPaths> = {};
  const targets: Record<string, string> = {};
  for (const [name, file] of Object.entries(resolved.files)) {
    if (file.ref !== undefined) {
      files[name] = file;
      continue;
    }
    const from = resolved.paths[name] as CallPaths;
    if (file.mode !== 'in') targets[name] = from as string;
    if (file.mode === 'out') {
      files[name] = file;
      continue;
    }
    files[name] = {
      ...file,
      kind: typeof from === 'string' ? kindAt(from) : 'dir',
    };
    inputs[name] = from;
  }
  return {
    start: {agent: AGENT.name, project: cwd},
    archive: packCall({
      agent: AGENT.name,
      envelope: {files, args: resolved.args},
      inputs,
    }),
    targets,
  };
}
