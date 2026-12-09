import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
  watch,
  type FSWatcher,
} from 'node:fs';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {test} from 'node:test';
import {runScenario, type Scenario} from './run.ts';

interface Message {
  role: string;
  content?: unknown;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    function: {name: string; arguments: string};
  }>;
}

interface CancellationPoint {
  jobId: string;
  requestFile: string;
}

function bodyText(message: Message): string {
  if (typeof message.content === 'string') return message.content;
  if (!Array.isArray(message.content)) return '';
  return message.content
    .map((part: {text?: unknown}) =>
      typeof part.text === 'string' ? part.text : '',
    )
    .join('');
}

// Require completed real tool results, not a planned/canned model response.
function cancellationPoint(
  messages: readonly Message[],
  requestFile: string,
): CancellationPoint | undefined {
  if (
    !messages.some(
      message =>
        message.role === 'user' &&
        bodyText(message).includes('TRACE_WHOLE_RUN_CANCEL_CHILD'),
    )
  ) {
    return undefined;
  }
  const results = messages.filter(message => message.role === 'tool');
  const started = results
    .map(message =>
      /started background job ([A-Za-z0-9_:-]+)/u.exec(bodyText(message)),
    )
    .find(match => match?.[1] !== undefined);
  const jobId = started?.[1];
  if (jobId === undefined) return undefined;
  const lastCall = messages
    .filter(message => message.role === 'assistant')
    .flatMap(message => message.tool_calls ?? [])
    .at(-1);
  if (
    lastCall === undefined ||
    !lastCall.function.name.endsWith('job_output')
  ) {
    return undefined;
  }
  const args = JSON.parse(lastCall.function.arguments) as {
    job_id?: string;
    wait?: boolean;
    timeout_ms?: number;
  };
  if (
    args.job_id !== jobId ||
    args.wait !== true ||
    (args.timeout_ms ?? 0) < 10000
  ) {
    return undefined;
  }
  const output = results.find(message => message.tool_call_id === lastCall.id);
  if (
    output === undefined ||
    !bodyText(output).includes('WHOLE_RUN_MANAGED_JOB_RUNNING') ||
    !bodyText(output).includes('[status: running')
  ) {
    return undefined;
  }
  return {jobId, requestFile};
}

async function bounded<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('whole-run cleanup deadline exceeded')),
          milliseconds,
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function scenarioFor(tau: string): Scenario {
  return {
    tau,
    files: {'project/probe.md': 'Whole-run native cancellation probe.\n'},
    call: {files: {project: 'project', report: 'out/report.json'}},
    steps: [
      {
        tool: 'subagent',
        args: {
          description: 'Own a live managed job until whole-run cancellation',
          prompt:
            'TRACE_WHOLE_RUN_CANCEL_CHILD. Start the fixture long job as a managed background command, then wait for its output. Do not detach or finish voluntarily.',
        },
      },
      {
        tool: 'read',
        waitFor: 'WHOLE_RUN_CHILD_MUST_NOT_COMPLETE',
        args: {file_path: '/tau/out/report.json'},
      },
    ],
    final: 'UNEXPECTED_WHOLE_RUN_NORMAL_COMPLETION',
    runs: [
      {
        match: 'TRACE_WHOLE_RUN_CANCEL_CHILD',
        steps: [
          {
            tool: 'bash',
            args: {
              description: 'Start a non-detached long Node managed job',
              command: 'node /tau/self/long-job.mjs',
              run_in_background: true,
            },
          },
          {
            tool: 'job_output',
            captures: {job: 'started background job ([A-Za-z0-9_:-]+)'},
            args: {
              job_id: '{{capture:job}}',
              wait: true,
              timeout_ms: 10000,
            },
            untilToolText: 'WHOLE_RUN_JOB_MUST_NEVER_FINISH',
          },
        ],
        final: 'WHOLE_RUN_CHILD_UNEXPECTED_NORMAL_COMPLETION',
      },
    ],
  };
}

test('cancellation witness requires the child live-job result and a real waiting read', () => {
  const user: Message = {
    role: 'user',
    content: 'TRACE_WHOLE_RUN_CANCEL_CHILD',
  };
  const launch: Message = {
    role: 'tool',
    content: 'started background job job-123',
  };
  assert.equal(cancellationPoint([user, launch], 'snapshot'), undefined);
  const waiting: Message = {
    role: 'assistant',
    tool_calls: [
      {
        id: 'call-read',
        function: {
          name: 'job_output',
          arguments: JSON.stringify({
            job_id: 'job-123',
            wait: true,
            timeout_ms: 10000,
          }),
        },
      },
    ],
  };
  assert.equal(
    cancellationPoint([user, launch, waiting], 'snapshot'),
    undefined,
  );
  const output: Message = {
    role: 'tool',
    tool_call_id: 'call-read',
    content: 'WHOLE_RUN_MANAGED_JOB_RUNNING\n[status: running]',
  };
  assert.deepEqual(
    cancellationPoint([user, launch, waiting, output], 'snapshot'),
    {jobId: 'job-123', requestFile: 'snapshot'},
  );
  assert.equal(
    cancellationPoint(
      [
        user,
        launch,
        waiting,
        {...output, content: 'WHOLE_RUN_MANAGED_JOB_RUNNING\n[status: killed]'},
      ],
      'snapshot',
    ),
    undefined,
  );
});

test(
  'whole-run abort drains a native child and live managed job before removing its box',
  {
    skip: process.env.FLEET_TRACE_CANCEL_E2E !== '1',
    timeout: 150000,
  },
  async t => {
    const root = await mkdtemp(join(tmpdir(), 'fleet-trace-whole-cancel-'));
    const title = `whole-run-cancel-${randomUUID()}`;
    const tau = join(root, title);
    const source = fileURLToPath(
      new URL('../../../examples/whole-run-cancel', import.meta.url),
    );
    await cp(source, tau, {recursive: true});
    const scenario = join(root, 'scenario.json');
    await writeFile(scenario, JSON.stringify(scenarioFor(tau), null, 2));
    const out = join(root, 'evidence');
    const requestDir = join(out, 'requests');
    const controller = new AbortController();
    const ready = Promise.withResolvers<CancellationPoint>();
    let watcher: FSWatcher | undefined;
    let found = false;
    // requests/ exists before runScenario's first asynchronous step.
    const running = runScenario(
      scenario,
      out,
      AbortSignal.any([controller.signal, t.signal]),
    );
    const outcome = running.then(
      () => ({rejected: false}),
      () => ({rejected: true}),
    );
    const deadline = setTimeout(() => {
      ready.reject(new Error('live managed-job readiness deadline exceeded'));
      controller.abort();
    }, 90000);
    const scan = (): void => {
      if (found) return;
      try {
        for (const name of readdirSync(requestDir)) {
          if (!name.endsWith('.json')) continue;
          let body: {messages?: Message[]};
          try {
            body = JSON.parse(readFileSync(join(requestDir, name), 'utf8')) as {
              messages?: Message[];
            };
          } catch (error) {
            // Creation may be observed before the JSON writer finishes.
            if (error instanceof SyntaxError) continue;
            throw error;
          }
          const point = cancellationPoint(body.messages ?? [], name);
          if (point !== undefined) {
            found = true;
            ready.resolve(point);
            return;
          }
        }
      } catch (error) {
        ready.reject(error);
        controller.abort();
      }
    };
    try {
      watcher = watch(requestDir, {persistent: false}, scan);
      watcher.on('error', error => {
        ready.reject(error);
        controller.abort();
      });
      scan();
      const point = await Promise.race([
        ready.promise,
        outcome.then(() => {
          throw new Error('run settled before live managed-job cancellation');
        }),
      ]);
      clearTimeout(deadline);
      controller.abort();
      await assert.rejects(
        bounded(running, 30000),
        /fleet-trace: interrupted/u,
      );
      watcher.close();
      watcher = undefined;
      // Match privately: failed assertions must never print raw logs.
      const privateLog = await readFile(join(out, 'dsh.log'), 'utf8');
      const removed =
        /released session-[0-9a-f-]+, and removed its box [A-Za-z0-9_-]+/u.test(
          privateLog,
        );
      assert.equal(removed, true, 'backend release/removal evidence missing');
      assert.equal(existsSync(join(out, 'work', 'out', 'report.json')), false);
      // Read-only query, filtered by this fixture's unique TAU title.
      const docker = await promisify(execFile)(
        'docker',
        ['ps', '-aq', '--filter', `label=fleet.label.tau.title=${title}`],
        {timeout: 10000},
      );
      assert.equal(docker.stdout.trim() === '', true, 'fixture box remains');
      await writeFile(
        join(out, 'cancellation-evidence.json'),
        JSON.stringify(
          {
            observedLiveManagedJob: true,
            jobId: point.jobId,
            requestFile: point.requestFile,
            interrupted: true,
            backendRemovedBox: removed,
            matchingContainersRemaining: false,
          },
          null,
          2,
        ),
      );
      t.diagnostic(
        'WHOLE_RUN_CANCELLATION_PASS: live job observed, backend removed box, no fixture containers remain',
      );
    } finally {
      clearTimeout(deadline);
      watcher?.close();
      controller.abort();
      // Preserve private state if broken cancellation exceeds the bound.
      await bounded(outcome, 30000);
      await rm(root, {recursive: true, force: true});
    }
  },
);
