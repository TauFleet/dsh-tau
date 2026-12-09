/**
 * Admitting a run's call, as tau's backend SDK does
 * (https://github.com/TauFleet/tau/blob/main/docs/spec/backend.md): its tau,
 * which comes first, read into a folder of its own, the call checked against
 * it, and then every content read, and so the whole call checked, before
 * anything is made of it. Where the box places each file is its layout's
 * (./placement.ts); here, only whether the call fits, and what the tau asks of
 * dsh-tau, its entry in tau.json's `backends`, as dsh-tau's addition to
 * TAU_DEV.md (../../primers/TAU_DEV.md) says.
 * @module @sleepymug/dsh-tau/tau/admission
 */

import {randomUUID} from 'node:crypto';
import {dirname, join} from 'node:path';
import {type Admitted, createBackendSdk} from '@sleepymug/tau/backend';
import type {Envelope} from '@sleepymug/tau/core';
import {extractContent} from '@sleepymug/tau/transfer';
import {decodeCall} from '@sleepymug/tau/wire-tar';
import {messageOf} from '../util/error.ts';
import {
  createPrivateStaging,
  removePrivateStaging,
} from '../util/private-staging.ts';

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

/** Where a call's tau is read into, and what names it in a refusal. */
export interface AdmitOptions {
  /**
   * A folder the tau is read into, which is removed once the call is admitted,
   * or refused.
   */
  scratch: string;
  /** What names the tau in a refusal, in place of `scratch`. */
  title: string;
}

/**
 * Admit a call, tau's archive of the run's envelope, the tau, and the content
 * of its files.
 */
export async function admit(
  call: AsyncIterable<Uint8Array>,
  {scratch, title}: AdmitOptions,
): Promise<Accepted> {
  // extractContent requires an absent destination, inside our owned wrapper.
  const staging = await createPrivateStaging(
    `${scratch}.admission-${randomUUID()}`,
    dirname(scratch),
  );
  const extracted = join(staging.path, 'self');
  try {
    return await read(call, extracted);
  } catch (error) {
    throw new Error(
      messageOf(error).replaceAll(extracted, `the tau ${title}`),
      {
        cause: error,
      },
    );
  } finally {
    await removePrivateStaging(staging);
  }
}

async function read(
  call: AsyncIterable<Uint8Array>,
  tauDir: string,
): Promise<Accepted> {
  const {json, contents} = await decodeCall(call);
  let admitted: Admitted | undefined;
  for await (const content of contents) {
    if (content.file !== undefined) {
      if (admitted === undefined) {
        throw new Error(
          'dsh-tau: the call breaks the spec: its tau does not come first',
        );
      }
      for await (const _ of content.entries) {
        // Read past: a file's entries are not extracted.
      }
      continue;
    }
    await extractContent(content, tauDir);
    try {
      admitted = createBackendSdk().admit(json, tauDir);
    } catch (error) {
      throw new Error(`dsh-tau: ${messageOf(error)}`, {cause: error});
    }
  }
  if (admitted === undefined) {
    throw new Error('dsh-tau: the call breaks the spec: it carries no tau');
  }
  const {envelope, tau} = admitted;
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

/** What the tau asks of dsh-tau, its entry in `backends`, checked. */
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
