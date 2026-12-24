#!/usr/bin/env node
/**
 * `fleet-trace <scenario.json> [out]`: run a scenario on a scratch
 * gateway (./run.ts), and write what the model was sent to `out`, by default
 * /tmp/fleet-trace/<scenario's name>.
 * @module @sleepymug/fleet-trace/cli
 */

import {basename, extname, join, resolve} from 'node:path';
import {messageOf} from './error.ts';
import {runScenario} from './run.ts';

const [scenario, out] = process.argv.slice(2);
if (scenario === undefined || scenario.startsWith('-')) {
  process.stderr.write('usage: fleet-trace <scenario.json> [out]\n');
  process.exit(2);
}
const name = basename(scenario, extname(scenario));
const target = resolve(out ?? join('/tmp/fleet-trace', name));
// An interrupted run cleans up before it exits: the session and its box, dsh,
// the scratch folder.
const interrupt = new AbortController();
process
  .once('SIGINT', () => {
    interrupt.abort();
  })
  .once('SIGTERM', () => {
    interrupt.abort();
  });
// The reader of its output gone, as `fleet-trace … | head` leaves it once it
// read its lines, which SIGPIPE ends a program for, Node ignoring it and
// failing the write, EPIPE, in its place: the run stops as an interrupt stops
// it, cleaning up, and the command ends saying nothing more, 141, as a
// program SIGPIPE ends.
let readerGone = false;
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') {
      throw error;
    }
    readerGone = true;
    process.exitCode = 141;
    interrupt.abort();
  });
}
try {
  await runScenario(resolve(scenario), target, interrupt.signal);
  process.stdout.write(`${target}\n`);
} catch (error) {
  process.stderr.write(`${messageOf(error)}\n`);
  process.exitCode = interrupt.signal.aborted ? 130 : 1;
}
if (readerGone) process.exitCode = 141;
