/**
 * Admitting a run of a TAU, as tau's runner helpers do
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/runner.md), into its
 * plan, dsh-arun's (https://github.com/TauFleet/dsh-arun/blob/dev/docs/dsh-arun/runs.md):
 * its TAU, which its submit brings first, or the registered one, is read into
 * the run's box's layout, in the run's folder, as the box will have it at its
 * root (./layout.ts); the call is checked against it, each file placed there
 * and checked; its args, its prompt and its init are expanded with where the
 * box has each file; and the run's context and tau's primers, with dsh-tau's
 * additions, are written there. All before any box is made: the layout stays
 * in the run's folder, which every furnishing of the box puts in it as one
 * tree (./harness.ts). And what the TAU asks of dsh-tau, its entry in
 * tau.json's `backends`, as dsh-tau's addition to TAU_DEV.md
 * (../../primers/TAU_DEV.md) says, is read here.
 * @module @sleepymug/dsh-tau/tau/admission
 */

import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {Envelope} from '@sleepymug/arun';
import {unpackCall} from '@sleepymug/arun/wire-tar';
import type {
  Admission,
  PlacedFile,
  RunFolder,
} from '@sleepymug/dsh-arun/harness';
import {unpackTau} from '@sleepymug/tau/format';
import {type AdmittedTau, admitTau} from '@sleepymug/tau/runner';
import {PRIMERS, textOf} from '../primers/primers.ts';
import {messageOf} from '../util/error.ts';
import {CONTEXT, CONTEXT_VARIABLE, FOLDERS, SELF, placer} from './layout.ts';

/** dsh-tau's name in tau.json's `backends`, whose entry is its own. */
export const BACKEND = 'dsh-tau';

/**
 * The environment of every process in a TAU's run's box: where its run's
 * context is.
 */
export const BOX_ENV: Record<string, string> = {
  [CONTEXT_VARIABLE]: CONTEXT,
};

/** dsh-tau's own part of a run's plan, which dsh-arun keeps with the run. */
export interface TauPlan {
  /** The names of the TAU's skills. */
  skills: string[];
  /**
   * The TAU's init, its command, its placeholders expanded; none for a TAU
   * without one.
   */
  init?: {command: string};
}

/** What a run is admitted as, beside its TAU and its call. */
export interface AdmitOptions {
  /** The agent the run is of, which names the TAU in a refusal too. */
  agent: string;
  /** The run's folder, where its box's layout is kept. */
  folder: RunFolder;
  /** The image of a run whose TAU asks for none; the gateway's without it. */
  image?: string;
}

/** Where a run's box's layout is, in its folder. */
export function layoutOf(folder: RunFolder): string {
  return join(folder.dir, 'layout');
}

/**
 * Admit a run: `tau`, tau's archive of the TAU it runs, and `call`, arun's
 * archive of its envelope and the content of its files, laid out as the
 * run's box has them.
 */
export async function admit(
  tau: AsyncIterable<Uint8Array>,
  call: AsyncIterable<Uint8Array>,
  {agent, folder, image}: AdmitOptions,
): Promise<Admission<TauPlan>> {
  const root = layoutOf(folder);
  try {
    return await layOut(tau, call, agent, root, image);
  } catch (error) {
    throw new Error(
      messageOf(error)
        .replaceAll(join(root, SELF), `the TAU ${agent}`)
        .replaceAll(root, ''),
      {cause: error},
    );
  }
}

/**
 * Lay a run's box out from its TAU and its call, of the agent `agent`, in
 * `root`, as the box will have it at its root.
 */
async function layOut(
  bytes: AsyncIterable<Uint8Array>,
  call: AsyncIterable<Uint8Array>,
  agent: string,
  root: string,
  image: string | undefined,
): Promise<Admission<TauPlan>> {
  const at = (path: string): string => join(root, path);
  for (const folder of Object.values(FOLDERS)) {
    await mkdir(at(folder), {recursive: true});
  }
  const tau = await unpackTau(bytes, at(SELF));
  let admitted: AdmittedTau | undefined;
  const places: {[name: string]: string} = {};
  await unpackCall(call, {
    place(envelope) {
      try {
        admitted = admitTau(tau, envelope, agent);
      } catch (error) {
        throw new Error(`dsh-tau: ${messageOf(error)}`, {cause: error});
      }
      const place = placer();
      for (const [name, file] of Object.entries(admitted.envelope.files)) {
        places[name] = place(name, file);
      }
      return rooted(places, at);
    },
  });
  const {envelope} = admitted as AdmittedTau;
  (admitted as AdmittedTau).place(rooted(places, at));
  // Expanded with where the box has each file, not where it is laid out.
  const run = tau.expand(envelope, places, SELF);
  for (const [name, {mode, kind}] of Object.entries(envelope.files)) {
    if (mode === 'out' && kind === 'dir') {
      await mkdir(at(places[name] as string), {recursive: true});
    }
  }
  await writeFile(
    at(CONTEXT),
    `${JSON.stringify({self: SELF, files: places, args: run.args}, null, 2)}\n`,
  );
  for (const primer of PRIMERS) {
    await writeFile(at(primer.box), textOf(primer));
  }
  const asked = askedOf(tau.backends[BACKEND] ?? {}).image ?? image;
  return {
    run: {
      cwd: FOLDERS.replace,
      files: placed(envelope, tau.files, places),
      prompt: run.prompt,
      init: run.init !== undefined,
      box: {env: BOX_ENV, ...(asked === undefined ? {} : {image: asked})},
    },
    harness: {
      skills: tau.skills.map(skill => skill.name),
      ...(run.init === undefined ? {} : {init: {command: run.init}}),
    },
  };
}

/**
 * Each file of a run, as its call has it, with what `tau.json` says it is, and
 * where its box has it.
 */
function placed(
  envelope: Envelope,
  declared: {readonly [name: string]: {readonly description?: string}},
  places: {[name: string]: string},
): {[name: string]: PlacedFile} {
  return Object.fromEntries(
    Object.entries(envelope.files).map(([name, file]) => {
      const description = declared[name]?.description;
      const place = places[name] as string;
      return [
        name,
        description === undefined
          ? {...file, place}
          : {...file, description, place},
      ];
    }),
  );
}

/** Each place, where `at` has it. */
function rooted(
  places: {[name: string]: string},
  at: (path: string) => string,
): {[name: string]: string} {
  return Object.fromEntries(
    Object.entries(places).map(([name, place]) => [name, at(place)]),
  );
}

/** What the TAU asks of dsh-tau, its entry in `backends`, checked. */
function askedOf(asked: {readonly [key: string]: unknown}): {image?: string} {
  const {image, ...rest} = asked;
  const [key] = Object.keys(rest);
  if (key !== undefined) {
    throw new Error(
      `dsh-tau: tau.json: \`backends\`: ${BACKEND}: unknown key ${JSON.stringify(key)}`,
    );
  }
  if (image !== undefined && (typeof image !== 'string' || image === '')) {
    throw new Error(
      `dsh-tau: tau.json: \`backends\`: ${BACKEND}: \`image\` must be the name of an image fleet's gateway admitted`,
    );
  }
  return image === undefined ? {} : {image};
}
