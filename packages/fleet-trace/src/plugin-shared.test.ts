import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {ScriptedModel} from './model.ts';
import {runScenario} from './run.ts';

async function call(
  port: number,
  messages: object[],
): Promise<{name?: string; args?: unknown; text?: string}> {
  const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
    method: 'POST',
    body: JSON.stringify({
      messages,
      tools: [{type: 'function', function: {name: 'read'}}],
    }),
  });
  assert.equal(response.status, 200);
  for (const line of (await response.text()).split('\n')) {
    if (!line.startsWith('data: {')) continue;
    const delta = (
      JSON.parse(line.slice(6)) as {
        choices: Array<{
          delta: {
            content?: string;
            tool_calls?: Array<{function: {name: string; arguments: string}}>;
          };
        }>;
      }
    ).choices[0]?.delta;
    const tool = delta?.tool_calls?.[0]?.function;
    if (tool !== undefined) {
      return {name: tool.name, args: JSON.parse(tool.arguments)};
    }
    if (delta?.content !== undefined) return {text: delta.content};
  }
  throw new Error('no model answer');
}

test('scripted parent waits for a native notice without advancing its real-tool script', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fleet-trace-wait-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const model = await ScriptedModel.start(
    [
      {
        tool: 'read',
        args: {file_path: '/project/result'},
        waitFor: 'EXECUTOR_COMPLETE',
      },
    ],
    'collected',
    root,
  );
  t.after(() => model.close());
  model.prompt = 'root marker';
  const initial = [{role: 'user', content: 'root marker'}];
  assert.equal((await call(model.port, initial)).name, 'wait_agent');
  const notified = [
    ...initial,
    {role: 'tool', tool_call_id: 'trace_wait_1', content: 'pending input'},
    {
      role: 'user',
      content:
        'Background subagent 123456 finished: EXECUTOR_COMPLETE evidence',
    },
  ];
  assert.equal((await call(model.port, notified)).name, 'read');
  assert.equal(
    (
      await call(model.port, [
        ...notified,
        {role: 'tool', tool_call_id: 'call_2', content: 'actual evidence'},
      ])
    ).text,
    'collected',
  );
  assert.deepEqual(model.errors, []);
});

test('managed job waits repeat against real output and do not skip the following evidence check', async t => {
  const root = await mkdtemp(join(tmpdir(), 'fleet-trace-job-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const model = await ScriptedModel.start(
    [
      {
        tool: 'job_output',
        args: {job_id: 'job-1', wait: true},
        untilToolText: 'EXECUTOR_JOB_PASS',
      },
      {
        tool: 'read',
        args: {file_path: '/project/result'},
        expectToolText: 'EXECUTOR_JOB_PASS',
      },
    ],
    'collected',
    root,
  );
  t.after(() => model.close());
  model.prompt = 'job root';
  const initial = [{role: 'user', content: 'job root'}];
  assert.equal((await call(model.port, initial)).name, 'job_output');
  const running = [
    ...initial,
    {role: 'tool', tool_call_id: 'call_1', content: 'still running'},
  ];
  assert.equal((await call(model.port, running)).name, 'job_output');
  assert.equal(
    (
      await call(model.port, [
        ...running,
        {
          role: 'tool',
          tool_call_id: 'trace_retry_2',
          content: 'EXECUTOR_JOB_PASS',
        },
      ])
    ).name,
    'read',
  );
});

test(
  'original plugin, native shared sessions, managed jobs and real VCS execute without LLM credentials',
  {
    skip:
      process.env.FLEET_TRACE_PLUGIN_E2E !== '1' ||
      !process.env.VERIPOWER_ROOT ||
      !process.env.FLEET_TRACE_IMAGE,
    timeout: 300000,
  },
  async t => {
    const root = await mkdtemp(join(tmpdir(), 'fleet-trace-plugin-e2e-'));
    t.after(() => rm(root, {recursive: true, force: true}));
    const out = join(root, 'evidence');
    const scenario = fileURLToPath(
      new URL('../scenarios/veripower-shared.json', import.meta.url),
    );
    await runScenario(scenario, out, t.signal);
    const report = JSON.parse(
      await readFile(join(out, 'work', 'out', 'report.json'), 'utf8'),
    ) as {ok: boolean; scripted: boolean; engineeringSignoff: boolean};
    assert.equal(report.ok, true);
    assert.equal(report.scripted, true);
    assert.equal(report.engineeringSignoff, false);
  },
);
