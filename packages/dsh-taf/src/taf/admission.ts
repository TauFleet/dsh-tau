/**
 * Admitting a run of a TAF, as tau's runner helpers do
 * (https://github.com/TauFleet/tau/blob/dev/docs/taf/runner.md), into its
 * plan, dsh-tau's (https://github.com/TauFleet/dsh-tau/blob/dev/docs/dsh-tau/runs.md):
 * its TAF, which its submit brings first, or the registered one, is read into
 * the run's box's layout, in the run's folder, as the box will have it at its
 * root (./layout.ts); the call is checked against it, each file placed there
 * and checked; its args, its prompt and its init are expanded with where the
 * box has each file; and the run's context and tau's primers, with dsh-taf's
 * additions, are written there. All before any box is made: the layout stays
 * in the run's folder, which every furnishing of the box puts in it as one
 * tree (./harness.ts). And what the TAF asks of dsh-taf, its entry in
 * taf.json's `backends`, as dsh-taf's addition to TAF_DEV.md
 * (../../primers/TAF_DEV.md) says, is read here.
 * @module @sleepymug/dsh-taf/taf/admission
 */

import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {unpackCall} from '@sleepymug/tau/wire-tar';
import {placedFiles} from '@sleepymug/dsh-tau/files';
import type {Admission, RunFolder} from '@sleepymug/dsh-tau/harness';
import type {Envelope} from '@sleepymug/tau/api';
import {type Taf, unpackTaf} from '@sleepymug/tau/taf';
import {type AdmittedTaf, admitTaf} from '@sleepymug/tau/taf/runner';
import {CALL_CAP, FLEET_SERVICE} from '@sleepymug/fleet-protocol/wire';
import {PRIMERS, textOf} from '../primers/primers.ts';
import {messageOf} from '../util/error.ts';
import {CONTEXT, CONTEXT_VARIABLE, FOLDERS, SELF, placer} from './layout.ts';

/** dsh-taf's name in taf.json's `backends`, whose entry is its own. */
export const BACKEND = 'dsh-taf';

/**
 * The environment of every process in a TAF's run's box: where its run's
 * context is.
 */
export const BOX_ENV: Record<string, string> = {
  [CONTEXT_VARIABLE]: CONTEXT,
};

/** What a run's box is granted whose TAF asks for the gateway's `fleet`. */
const FLEET_CALL = `${FLEET_SERVICE}:${CALL_CAP}`;

/** dsh-taf's own part of a run's plan, which dsh-tau keeps with the run. */
export interface TafPlan {
  /** The names of the TAF's skills. */
  skills: string[];
  /**
   * The TAF's init, its command, its placeholders expanded; none for a TAF
   * without one.
   */
  init?: {command: string};
}

/** What a run is admitted as, beside its TAF and its call. */
export interface AdmitOptions {
  /** The agent the run is of, which names the TAF in a refusal too. */
  agent: string;
  /** The run's folder, where its box's layout is kept. */
  folder: RunFolder;
  /** The image of a run whose TAF asks for none; the gateway's without it. */
  image?: string;
}

/** Where a run's box's layout is, in its folder. */
export function layoutOf(folder: RunFolder): string {
  return join(folder.dir, 'layout');
}

/**
 * Admit a run: `taf`, tau's archive of the TAF it runs, and `call`, tau's
 * archive of its envelope and the content of its files, laid out as the
 * run's box has them.
 */
export async function admit(
  taf: AsyncIterable<Uint8Array>,
  call: AsyncIterable<Uint8Array>,
  {agent, folder, image}: AdmitOptions,
): Promise<Admission<TafPlan>> {
  const root = layoutOf(folder);
  try {
    return await layOut(taf, call, agent, root, image);
  } catch (error) {
    // Its paths the box's, as the caller knows them, not the layout's.
    const message = messageOf(error)
      .replaceAll(join(root, SELF), `the TAF ${agent}`)
      .replaceAll(root, '');
    throw new Error(message, {cause: error});
  }
}

/** Where each file of a call is, by its name. */
type Places = Record<string, string>;

/**
 * Lay a run's box out from its TAF and its call, of the agent `agent`, in
 * `root`, as the box will have it at its root.
 */
async function layOut(
  bytes: AsyncIterable<Uint8Array>,
  call: AsyncIterable<Uint8Array>,
  agent: string,
  root: string,
  image: string | undefined,
): Promise<Admission<TafPlan>> {
  const at = (path: string): string => join(root, path);
  for (const folder of Object.values(FOLDERS)) {
    await mkdir(at(folder), {recursive: true});
  }
  const taf = await unpackTaf(bytes, at(SELF));
  const {envelope, places} = await placeCall(call, taf, agent, at);
  // Expanded with where the box has each file, not where it is laid out.
  const run = taf.expand(envelope, places, SELF);
  await makeOutFolders(envelope, places, at);
  const context = {self: SELF, files: places, args: run.args};
  await writeFile(at(CONTEXT), `${JSON.stringify(context, null, 2)}\n`);
  for (const primer of PRIMERS) {
    await writeFile(at(primer.box), textOf(primer));
  }
  const asked = askedOf(taf.backends[BACKEND] ?? {});
  return {
    run: {
      cwd: FOLDERS.replace,
      files: placedFiles(envelope, taf.files, places),
      prompt: run.prompt,
      init: run.init !== undefined,
      box: {
        env: BOX_ENV,
        image: asked.image ?? image,
        grant: asked.fleet === true ? [FLEET_CALL] : undefined,
      },
    },
    harness: {
      skills: taf.skills.map(skill => skill.name),
      init: run.init === undefined ? undefined : {command: run.init},
    },
  };
}

/**
 * Unpack `call`, checked against its TAF, each file at its place where `at`
 * has it, and check the files there.
 * @returns the call, and where the box will have each file.
 */
async function placeCall(
  call: AsyncIterable<Uint8Array>,
  taf: Taf,
  agent: string,
  at: (path: string) => string,
): Promise<{envelope: Envelope; places: Places}> {
  const places: Places = {};
  let admitted: AdmittedTaf | undefined;
  await unpackCall(call, {
    place(given) {
      admitted = admittedAs(taf, given, agent);
      const place = placer();
      for (const [name, file] of Object.entries(admitted.envelope.files)) {
        places[name] = place(name, file);
      }
      return rooted(places, at);
    },
  });
  // Set as the call's envelope came, first in its archive.
  const placed = admitted as AdmittedTaf;
  const {envelope} = placed;
  placed.place(rooted(places, at));
  return {envelope, places};
}

/** `given`, checked against its TAF; a refusal says it is dsh-taf's. */
function admittedAs(taf: Taf, given: Envelope, agent: string): AdmittedTaf {
  try {
    return admitTaf(taf, given, agent);
  } catch (error) {
    throw new Error(`dsh-taf: ${messageOf(error)}`, {cause: error});
  }
}

/** Make the folder of each `out` file that is one, for the agent to fill. */
async function makeOutFolders(
  envelope: Envelope,
  places: Places,
  at: (path: string) => string,
): Promise<void> {
  for (const [name, {mode, kind}] of Object.entries(envelope.files)) {
    if (mode === 'out' && kind === 'dir') {
      await mkdir(at(places[name] as string), {recursive: true});
    }
  }
}

/** Each place, where `at` has it. */
function rooted(places: Places, at: (path: string) => string): Places {
  return Object.fromEntries(
    Object.entries(places).map(([name, place]) => [name, at(place)]),
  );
}

/**
 * What the TAF asks of dsh-taf, its entry in `backends`, checked: the image
 * its run's box runs, and whether the box has the gateway's own `fleet`, so
 * that its agent drives boxes of its own and calls models.
 */
function askedOf(asked: {readonly [key: string]: unknown}): {
  image?: string;
  fleet?: boolean;
} {
  const {image, fleet, ...rest} = asked;
  const [key] = Object.keys(rest);
  if (key !== undefined) {
    throw new Error(
      `dsh-taf: taf.json: \`backends\`: ${BACKEND}: unknown key ${JSON.stringify(key)}`,
    );
  }
  if (image !== undefined && (typeof image !== 'string' || image === '')) {
    throw new Error(
      `dsh-taf: taf.json: \`backends\`: ${BACKEND}: \`image\` must be the name of an image fleet's gateway admitted`,
    );
  }
  if (fleet !== undefined && typeof fleet !== 'boolean') {
    throw new Error(
      `dsh-taf: taf.json: \`backends\`: ${BACKEND}: \`fleet\` must be true or false`,
    );
  }
  return {image, fleet};
}
