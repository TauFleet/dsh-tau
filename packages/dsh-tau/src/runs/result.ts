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
      await pipeline(
        Readable.from(collect(ended, files, at, scratch)),
        createWriteStream(file, {mode: 0o600}),
      );
      // As the caller's adaptor reads it, so a result that would not fit its
      // run is not kept.
      const {json, contents} = await decodeResult(createReadStream(file));
      checkReport(json, files);
      for await (const content of contents) {
        for await (const _ of content.entries) {
          // Read to the end, as the adaptor reads a result.
        }
      }
      return json.failure === undefined
        ? {ok: json.ok, text: json.text}
        : {ok: json.ok, text: json.text, failure: json.failure};
    } catch (error) {
      if (unreachable(error)) throw error;
      // A run that failed keeps why it did, and gives back nothing.
      if (ended.ok) {
        ended = {
          ok: false,
          text: outcome.text,
          failure: `could not get back what the run gave: ${inBox(messageOf(error), scratch)}`,
        };
      }
    }
    await pipeline(
      Readable.from(packResult({...ended, outputs: {}}, {})),
      createWriteStream(file, {mode: 0o600}),
    );
    return ended;
  } finally {
    await removeTree(scratch);
  }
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
  let result = outcome;
  if (result.ok) {
    try {
      checkOutputs({files}, at);
    } catch (error) {
      result = {
        ok: false,
        text: outcome.text,
        failure: inBox(messageOf(error), scratch),
      };
    }
  }
  // Every output of a run that succeeded, and each that fits of one that
  // failed.
  const given = result.ok
    ? Object.entries(files).flatMap(([name, {mode}]) =>
        mode === 'in' ? [] : [name],
      )
    : fittingOutputs({files}, at);
  const outputs: {[name: string]: Output} = {};
  const sources: {[name: string]: string} = {};
  for (const name of given) {
    sources[name] = at[name] as string;
    outputs[name] = {kind: kindAt(sources[name])};
  }
  return packResult({...result, outputs}, sources);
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
