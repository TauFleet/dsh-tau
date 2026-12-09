import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {test} from 'node:test';
import {runScenario} from './run.ts';

const execute = promisify(execFile);
const probe = fileURLToPath(
  new URL('../../../examples/native-lifecycle/probe.mjs', import.meta.url),
);

interface Message {
  role: string;
  content?: unknown;
  tool_calls?: Array<{function: {name: string; arguments: string}}>;
}

async function rootFolder(t: {
  after(fn: () => Promise<void>): void;
}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'fleet-trace-native-lifecycle-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  return root;
}

async function requests(out: string): Promise<Message[]> {
  const dir = join(out, 'requests');
  const snapshots = await Promise.all(
    (await readdir(dir))
      .filter(name => name.endsWith('.json'))
      .map(
        async name =>
          JSON.parse(await readFile(join(dir, name), 'utf8')) as {
            messages?: Message[];
          },
      ),
  );
  return snapshots.flatMap(snapshot => snapshot.messages ?? []);
}

function startedIds(messages: readonly Message[]): Set<string> {
  return new Set(
    messages
      .filter(message => message.role === 'tool')
      .flatMap(message =>
        [
          ...(JSON.stringify(message.content) ?? '').matchAll(
            /started subagent ([A-Za-z0-9_-]+)/gu,
          ),
        ].map(match => match[1] as string),
      ),
  );
}

function addressedIds(messages: readonly Message[], tool: string): Set<string> {
  return new Set(
    messages
      .flatMap(message => message.tool_calls ?? [])
      .filter(call => call.function.name.endsWith(tool))
      .map(
        call =>
          (JSON.parse(call.function.arguments) as {agent_id: string}).agent_id,
      ),
  );
}

function hasNotice(
  messages: readonly Message[],
  id: string,
  marker: string,
): boolean {
  return messages.some(
    message =>
      message.role === 'user' &&
      (JSON.stringify(message.content) ?? '').includes(
        `Background subagent ${id}`,
      ) &&
      (JSON.stringify(message.content) ?? '').includes(marker),
  );
}

test('continuation fixture requires actual first-turn state and increments it exactly once', async t => {
  const root = await rootFolder(t);
  const project = join(root, 'project');
  const report = join(root, 'report.json');
  await mkdir(project);
  const context = join(root, 'context.json');
  await writeFile(
    context,
    JSON.stringify({files: {project, report}, args: {mode: 'continuation'}}),
  );
  const env = {...process.env, TAU_CONTEXT: context};
  await assert.rejects(execute(process.execPath, [probe, 'second'], {env}));
  await execute(
    process.execPath,
    [probe, 'record', 'child', 'unit-fixture-child'],
    {env},
  );
  await execute(process.execPath, [probe, 'first'], {env});
  await execute(process.execPath, [probe, 'second'], {env});
  await assert.rejects(execute(process.execPath, [probe, 'second'], {env}));
  await execute(process.execPath, [probe, 'collect-continuation'], {env});
  const result = JSON.parse(await readFile(report, 'utf8')) as {
    ok: boolean;
    state: {counter: number; history: string[]};
  };
  assert.equal(result.ok, true);
  assert.equal(result.state.counter, 2);
  assert.deepEqual(result.state.history, ['first', 'second']);
});

test(
  'native cold continuation resumes the exact completed child and original shared state',
  {
    skip: process.env.FLEET_TRACE_NATIVE_E2E !== '1',
    timeout: 180000,
  },
  async t => {
    const root = await rootFolder(t);
    const out = join(root, 'evidence');
    await runScenario(
      fileURLToPath(
        new URL('../scenarios/native-continuation.json', import.meta.url),
      ),
      out,
      t.signal,
    );
    const report = JSON.parse(
      await readFile(join(out, 'work', 'out', 'report.json'), 'utf8'),
    ) as {
      ok: boolean;
      childId: string;
      state: {counter: number; history: string[]};
    };
    assert.equal(report.ok, true);
    assert.equal(report.state.counter, 2);
    assert.deepEqual(report.state.history, ['first', 'second']);
    const messages = await requests(out);
    assert.deepEqual(startedIds(messages), new Set([report.childId]));
    assert.deepEqual(
      addressedIds(messages, 'send_message'),
      new Set([report.childId]),
    );
    assert.equal(
      hasNotice(messages, report.childId, 'FIRST_NATIVE_TURN_COMPLETE'),
      true,
    );
    assert.equal(
      hasNotice(messages, report.childId, 'SECOND_NATIVE_TURN_COMPLETE'),
      true,
    );
    assert.equal(
      JSON.stringify(messages).includes('__historical_step_must_not_execute__'),
      false,
    );
  },
);

test(
  'targeted native interrupt terminates only one of two concurrently running children',
  {
    skip: process.env.FLEET_TRACE_NATIVE_E2E !== '1',
    timeout: 180000,
  },
  async t => {
    const root = await rootFolder(t);
    const out = join(root, 'evidence');
    await runScenario(
      fileURLToPath(
        new URL('../scenarios/native-targeted-interrupt.json', import.meta.url),
      ),
      out,
      t.signal,
    );
    const report = JSON.parse(
      await readFile(join(out, 'work', 'out', 'report.json'), 'utf8'),
    ) as {
      ok: boolean;
      targetId: string;
      survivorId: string;
      stopped: {signal: string};
      survivor: {ok: boolean; survivedTargetInterrupt: boolean};
    };
    assert.equal(report.ok, true);
    assert.notEqual(report.targetId, report.survivorId);
    assert.ok(['SIGTERM', 'SIGINT'].includes(report.stopped.signal));
    assert.equal(report.survivor.ok, true);
    assert.equal(report.survivor.survivedTargetInterrupt, true);
    const messages = await requests(out);
    assert.deepEqual(
      startedIds(messages),
      new Set([report.targetId, report.survivorId]),
    );
    assert.deepEqual(
      addressedIds(messages, 'interrupt_agent'),
      new Set([report.targetId]),
    );
    assert.equal(
      hasNotice(messages, report.targetId, 'was stopped before it finished'),
      true,
    );
    assert.equal(
      hasNotice(messages, report.survivorId, 'SURVIVOR_NATIVE_COMPLETE'),
      true,
    );
  },
);
