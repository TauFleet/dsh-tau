/**
 * A TAF's init (https://github.com/TauFleet/tau/blob/main/docs/taf/init.md):
 * the command a run's box runs, `sh -c`, in the agent's working directory
 * before the agent, as the TAF harness's init (./harness.ts), whose exit says
 * what comes next: the agent skipped, init's stdout the run's final text; the
 * agent run on the prompt as it is; or, for any other ending, the agent run on
 * the prompt and told, after it, that init failed, with what it wrote.
 * @module @sleepymug/dsh-taf/taf/init
 */

import {create} from '@bufbuild/protobuf';
import type {InitStep, PlannedRun, RunBox} from '@sleepymug/dsh-tau/harness';
import {
  type Exit,
  type SpawnRequest,
  SpawnRequestSchema,
} from '@sleepymug/fleet-protocol/box';
import {initDecision} from '@sleepymug/tau/taf/runner';
import type {TafPlan} from './admission.ts';

/** How long a run's init, cancelled, has after SIGTERM before SIGKILL. */
const INIT_GRACE_MS = 5_000;

/** How a run's init ended. */
export interface InitEnd {
  /** Its exit code, or null when a signal killed it. */
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
}

/**
 * Run a run's init in its box, `sh -c` with its command, in the agent's working
 * directory, and say what comes next, as its exit says; the signal ends the
 * command's process group, by cancelling its call.
 * @param log - where what it decided is said.
 */
export async function runInit(
  run: PlannedRun<TafPlan>,
  box: RunBox,
  signal: AbortSignal,
  log: (message: string) => void,
): Promise<InitStep> {
  const {init} = run.harness;
  if (init === undefined) {
    throw new Error(`dsh-taf: the TAF of ${run.id} has no init`);
  }
  const end = await ran(box, init.command, run.cwd, signal);
  const next = nextOf(end);
  log(`the init of ${run.id} ${howEnded(end)}: ${next}`);
  if (next === 'skip') return {next: 'done', text: end.stdout};
  const prompt =
    next === 'run' ? run.prompt : fellBack(run.prompt, init.command, end);
  return {next: 'prompt', prompt};
}

/** Run `command` in the box, `sh -c`, in `cwd`, and say how it ended. */
async function ran(
  box: RunBox,
  command: string,
  cwd: string,
  signal: AbortSignal,
): Promise<InitEnd> {
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let end: InitEnd | undefined;
  const responses = box.api.spawn(starting(command, cwd), {signal});
  for await (const {response} of responses) {
    if (response.case === 'stdout') {
      stdout.push(Buffer.from(response.value));
    } else if (response.case === 'stderr') {
      stderr.push(Buffer.from(response.value));
    } else if (response.case === 'exit') {
      end = endOf(response.value, stdout, stderr);
    }
  }
  if (end === undefined) {
    throw new Error('the box said nothing of how the init ended');
  }
  return end;
}

/** How an init that exits so, having written `stdout` and `stderr`, ended. */
function endOf(exit: Exit, stdout: Buffer[], stderr: Buffer[]): InitEnd {
  return {
    code: exit.code ?? null,
    signal: exit.signal === '' ? null : exit.signal,
    stdout: Buffer.concat(stdout).toString('utf8'),
    stderr: Buffer.concat(stderr).toString('utf8'),
  };
}

/** What a spawn of `command` is asked: its start alone, no input after it. */
async function* starting(
  command: string,
  cwd: string,
): AsyncGenerator<SpawnRequest> {
  const program = {argv: ['sh', '-c', command], cwd};
  yield create(SpawnRequestSchema, {
    request: {case: 'start', value: {program, graceMs: INIT_GRACE_MS}},
  });
}

/** How an init ended, as the log and the prompt say it. */
function howEnded({code, signal}: InitEnd): string {
  return code === null
    ? `was killed by ${String(signal)}`
    : `exited with ${code}`;
}

/**
 * What an init's end has the run do, as tau's runner helpers say: an end
 * without a code falls back.
 */
export function nextOf({code}: InitEnd): 'skip' | 'run' | 'fallback' {
  return initDecision(code ?? undefined);
}

/**
 * The prompt of a run whose init failed: the TAF's own, then that init failed,
 * and what it wrote.
 */
export function fellBack(
  prompt: string,
  command: string,
  end: InitEnd,
): string {
  return (
    [
      prompt.trimEnd(),
      '',
      '---',
      '',
      `This TAF's init, ${code(command, 1)}, ran before you, and failed: it ${howEnded(end)}. Do the task yourself, without it; ` +
        "what it left at your files' places is still there.",
      '',
      `Its stdout:${written(end.stdout)}`,
      '',
      `Its stderr:${written(end.stderr)}`,
    ].join('\n') + '\n'
  );
}

/** What a stream got: nothing, or the text in a fenced block. */
function written(text: string): string {
  if (text === '') return ' nothing.';
  const lines = text.endsWith('\n') ? text : `${text}\n`;
  return `\n\n${code(lines, 3)}`;
}

/**
 * Text as code, inline or, from three backticks, fenced, in more backticks than
 * any run of them in it.
 */
function code(text: string, least: number): string {
  const longer = [...text.matchAll(/`+/gu)].map(([run]) => run.length + 1);
  const fence = '`'.repeat(Math.max(least, ...longer));
  if (least >= 3) return `${fence}\n${text}${fence}`;
  return fence.length > 1
    ? `${fence} ${text} ${fence}`
    : `${fence}${text}${fence}`;
}
