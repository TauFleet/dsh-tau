/**
 * Admitting a run's call, as tau's runner helpers do
 * (https://github.com/TauFleet/tau/blob/main/docs/spec/runner.md): its TAU,
 * which its submit brings first, read into a folder of its own, the call
 * checked against it, and then every content read, and so the whole call
 * checked, before anything is made of it. Where the box places each file is its
 * layout's (./placement.ts); here, only whether the call fits, and what the TAU
 * asks of dsh-tau, its entry in tau.json's `backends`, as dsh-tau's addition to
 * TAU_DEV.md (../../primers/TAU_DEV.md) says.
 * @module @sleepymug/dsh-tau/tau/admission
 */

import {rm} from 'node:fs/promises';
import type {Envelope} from '@sleepymug/arun';
import {decodeCall} from '@sleepymug/arun/wire-tar';
import {unpackTau} from '@sleepymug/tau/format';
import {type AdmittedTau, admitTau} from '@sleepymug/tau/runner';
import {messageOf} from '../util/error.ts';

/** dsh-tau's name in tau.json's `backends`, whose entry is its own. */
export const BACKEND = 'dsh-tau';

/**
 * What dsh-tau learns of a call before it makes anything of it, as it admits
 * it.
 */
export interface Accepted {
  /**
   * Each file of the call, checked against the tau, with what `tau.json` says
   * it is, for a file it declares.
   */
  files: {[name: string]: Envelope['files'][string] & {description?: string}};
  /** The names of the tau's skills. */
  skills: string[];
  /**
   * The admitted image the run's box runs, by its name, as the tau asks for
   * it; undefined when it asks for none.
   */
  image?: string;
}

/** Where a run's TAU is read into, and what names it in a refusal. */
export interface AdmitOptions {
  /**
   * A folder the TAU is read into, which is removed once the call is admitted,
   * or refused.
   */
  scratch: string;
  /** The agent the run is of, which names the TAU in a refusal too. */
  agent: string;
}

/**
 * Admit a run: `tau`, tau's archive of the TAU it runs, and `call`, arun's
 * archive of its envelope and the content of its files.
 */
export async function admit(
  tau: AsyncIterable<Uint8Array>,
  call: AsyncIterable<Uint8Array>,
  {scratch, agent}: AdmitOptions,
): Promise<Accepted> {
  try {
    return await read(tau, call, scratch, agent);
  } catch (error) {
    throw new Error(messageOf(error).replaceAll(scratch, `the TAU ${agent}`), {
      cause: error,
    });
  } finally {
    await rm(scratch, {recursive: true, force: true});
  }
}

async function read(
  bytes: AsyncIterable<Uint8Array>,
  call: AsyncIterable<Uint8Array>,
  tauDir: string,
  agent: string,
): Promise<Accepted> {
  const tau = await unpackTau(bytes, tauDir);
  const {json, contents} = await decodeCall(call);
  let admitted: AdmittedTau;
  try {
    admitted = admitTau(tau, json, agent);
  } catch (error) {
    throw new Error(`dsh-tau: ${messageOf(error)}`, {cause: error});
  }
  for await (const content of contents) {
    for await (const _ of content.entries) {
      // Read past: a file's entries are not extracted.
    }
  }
  const {envelope} = admitted;
  const {image} = askedOf(tau.backends[BACKEND] ?? {});
  return {
    files: Object.fromEntries(
      Object.entries(envelope.files).map(([name, file]) => {
        const description = tau.files[name]?.description;
        return [
          name,
          description === undefined ? file : {...file, description},
        ];
      }),
    ),
    skills: tau.skills.map(skill => skill.name),
    ...(image === undefined ? {} : {image}),
  };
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
