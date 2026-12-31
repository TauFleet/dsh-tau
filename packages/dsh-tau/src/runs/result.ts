/**
 * A run's result, as dsh-tau packs it from what the agent left in its box,
 * here, on the host: once the run ended, what is at the places of its `out`
 * and `replace` files is got back from the box into a folder here, and packed
 * and checked as tau's backend helpers collect a result
 * (https://github.com/TauFleet/tau/blob/dev/docs/spec/backend.md).
 * @module @sleepymug/dsh-tau/runs/result
 */

import {mkdir} from 'node:fs/promises';
import {createReadStream, createWriteStream} from 'node:fs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {
  checkOutputs,
  checkReport,
  type Envelope,
  fittingOutputs,
  hasOutput,
  kindAt,
  type Outcome,
  type Output,
} from '@sleepymug/tau/api';
import {decodeResult, packResult} from '@sleepymug/tau/wire-tar';
import {messageOf} from '../util/error.ts';
import {fetchOutputs} from '../files.ts';
import type {CollectBox, Outputs} from '../harness.ts';
import type {FleetBoxPort} from './ports.ts';
import {removeTree} from '../util/remove.ts';
import {unreachable} from '../util/unreachable.ts';

/**
 * Keep the result of a run, which ended as `outcome` says, in `file`: its
 * outputs, which `gather` gets back from the box into `scratch`, by default
 * what is at each `out` and `replace` file's place, checked as tau's backend
 * helpers check them: for a run that succeeded, every one, failing the run
 * when they do not fit the run's files, or the box cannot give them; for a run
 * that failed, each that fits, or nothing when the box cannot give them.
 * A gateway that cannot be reached says nothing of either: it throws, keeping
 * nothing, for the result to be packed once the gateway is back.
 * @param box - gives the run's box.
 * @param files - each file of the run, with where its box has it.
 * @param gather - gets the outputs back from the box into a folder here,
 *     giving where each is, by its file's name.
 * @returns how the run ended, as its result has it.
 */
export async function packIn(
  box: () => Promise<FleetBoxPort>,
  outcome: Outcome,
  files: {[name: string]: Envelope['files'][string] & {place: string}},
  file: string,
  scratch: string,
  gather: (box: CollectBox, into: string) => Promise<Outputs> = (from, into) =>
    fetchOutputs(from, files, into),
): Promise<Outcome> {
  let ended: Outcome = outcome.ok ? {ok: true, text: outcome.text} : outcome;
  try {
    try {
      const running = await box();
      await mkdir(scratch, {recursive: true});
      const at = await gather(collecting(running), scratch);
      await keep(collect(ended, files, at, scratch), file);
      return await readBack(file, files);
    } catch (error) {
      if (unreachable(error)) throw error;
      // A run that failed keeps why it did, and gives back nothing.
      if (ended.ok) {
        const why = inBox(messageOf(error), scratch);
        ended = {
          ok: false,
          text: outcome.text,
          failure: `could not get back what the run gave: ${why}`,
        };
      }
    }
    await keep(packResult({...ended, outputs: {}}, {}), file);
    return ended;
  } finally {
    await removeTree(scratch);
  }
}

/** Write the result's archive to `file`, over one there. */
async function keep(
  archive: AsyncIterable<Uint8Array>,
  file: string,
): Promise<void> {
  await pipeline(
    Readable.from(archive),
    createWriteStream(file, {mode: 0o600}),
  );
}

/**
 * Read the result kept in `file` to its end, as the caller's adaptor reads it,
 * so that one that would not fit its run, of files `files`, is not kept.
 * @returns how the run ended, as the result has it.
 */
async function readBack(
  file: string,
  files: Envelope['files'],
): Promise<Outcome> {
  const {json, contents} = await decodeResult(createReadStream(file));
  checkReport(json, files);
  for await (const content of contents) {
    for await (const _ of content.entries) {
      // Read, and checked as it is.
    }
  }
  const {ok, text, failure} = json;
  return failure === undefined ? {ok, text} : {ok, text, failure};
}

/**
 * The result's archive of a run that ended as `outcome` says, as tau's
 * backend helpers collect it: if it succeeded, what is at each `out` and
 * `replace` file's place, `at`, checked; if that does not fit, or the run
 * failed, a run that failed, giving back each that fits.
 */
function collect(
  outcome: Outcome,
  files: Envelope['files'],
  at: Outputs,
  scratch: string,
): AsyncIterable<Uint8Array> {
  const result = checked(outcome, files, at, scratch);
  // Every output of a run that succeeded, and each that fits of one that
  // failed.
  const given = result.ok ? outputsOf(files) : fittingOutputs({files}, at);
  const outputs: {[name: string]: Output} = {};
  const sources: {[name: string]: string} = {};
  for (const name of given) {
    const source = at[name] as string;
    sources[name] = source;
    outputs[name] = {kind: kindAt(source)};
  }
  return packResult({...result, outputs}, sources);
}

/** `outcome`, or a failure, for a success whose outputs do not fit. */
function checked(
  outcome: Outcome,
  files: Envelope['files'],
  at: Outputs,
  scratch: string,
): Outcome {
  if (!outcome.ok) return outcome;
  try {
    checkOutputs({files}, at);
    return outcome;
  } catch (error) {
    const failure = inBox(messageOf(error), scratch);
    return {ok: false, text: outcome.text, failure};
  }
}

/** The names of the files a run gives back. */
function outputsOf(files: Envelope['files']): string[] {
  const outputs = Object.entries(files).filter(([, file]) => hasOutput(file));
  return outputs.map(([name]) => name);
}

/** A run's box, as its outputs are got from it. */
function collecting(box: FleetBoxPort): CollectBox {
  return {id: box.id, api: box.api, get: from => box.get(from)};
}

/**
 * What a check here says, its paths the box's, as the agent knows them, not
 * where they were got back to.
 */
function inBox(text: string, scratch: string): string {
  return text.replaceAll(scratch, '');
}
