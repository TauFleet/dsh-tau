import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {
  BlockAssembler,
  createUserMessage,
  type GenerateOptions,
} from '@deepseek-ai/dsh-llm';
import {Agents, descriptors, Runs} from '@sleepymug/arun/rpc';
import {TestGateway} from '@sleepymug/fleet-gateway/testing';
import {echoHarness} from '../backend/echo.test.util.ts';
import {testBackend} from '../testing/index.ts';
import {FleetAdapter, ROUTE, runOfSession} from './adapter.ts';

/**
 * A fake OpenAI-compatible server, a custom provider of the gateway's: each
 * chat completion answered `Hello`, streamed, with its usage; and the user
 * message of each call.
 */
async function fakeOpenAI(t: {
  after(fn: () => Promise<void>): void;
}): Promise<{url: string; asked: string[]}> {
  const asked: string[] = [];
  const answer = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    const {messages} = JSON.parse(Buffer.concat(chunks).toString()) as {
      messages: Array<{role: string; content: unknown}>;
    };
    asked.push(JSON.stringify(messages.at(-1)?.content));
    res.writeHead(200, {'content-type': 'text/event-stream'});
    const chunk = (body: object): string =>
      `data: ${JSON.stringify({id: 'chat-1', object: 'chat.completion.chunk', created: 0, model: 'm1', ...body})}\n\n`;
    res.write(
      chunk({
        choices: [{index: 0, delta: {role: 'assistant', content: 'Hel'}}],
      }),
    );
    res.write(chunk({choices: [{index: 0, delta: {content: 'lo'}}]}));
    res.write(chunk({choices: [{index: 0, delta: {}, finish_reason: 'stop'}]}));
    res.write(
      chunk({
        choices: [],
        usage: {prompt_tokens: 10, completion_tokens: 2, total_tokens: 12},
      }),
    );
    res.end('data: [DONE]\n\n');
  };
  const server = createServer((req, res) => {
    void answer(req, res);
  });
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(
    () =>
      new Promise<void>(resolve => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  );
  const {port} = server.address() as AddressInfo;
  return {url: `http://127.0.0.1:${String(port)}/v1`, asked};
}

test("a run's session's call goes through the gateway to its model, saying the run, which the gateway keeps with the call's usage", async t => {
  const fake = await fakeOpenAI(t);
  const gateway = await TestGateway.open({
    models: {
      providers: {
        local: {
          api: 'openai-completions',
          baseUrl: fake.url,
          apiKey: 'LOCAL_KEY',
          models: [{id: 'm1', name: 'Model One', contextWindow: 32000}],
        },
      },
      env: {LOCAL_KEY: 'sk-public'},
    },
  });
  t.after(() => gateway.close());
  // dsh's user, who serves the harness whose run the session is.
  const ann = await gateway.client('ann');
  const work = await mkdtemp(join(tmpdir(), 'dsh-arun-models-'));
  const backend = await testBackend({work});
  t.after(async () => {
    await backend.close();
    await rm(work, {recursive: true, force: true});
  });
  // The harness, served as an arun backend.
  const harness = echoHarness();
  const served = await ann.serve(
    backend.definition({
      ...harness,
      service: {
        ...harness.service,
        schema: descriptors(),
        services: [Agents, Runs],
      },
    }),
  );
  t.after(() => {
    served.close();
  });

  const adapter = new FleetAdapter({
    models: ann.models,
    runOf: runOfSession({
      runOf: session => (session === 'session-run' ? session : undefined),
      harnessOf: session =>
        session === 'session-run' ? {service: {name: 'echo'}} : undefined,
    }),
    images: () => undefined,
    log: () => {},
  });
  assert.ok(
    (await adapter.listModels(ROUTE)).some(({id}) => id === 'local/m1'),
  );
  const call = async (session: string): Promise<string> => {
    const assembler = new BlockAssembler();
    for await (const chunk of adapter.stream({
      provider: ROUTE,
      model: 'local/m1',
      messages: [
        createUserMessage({
          content: [{type: 'text', text: `Hi from ${session}.`}],
          source: {kind: 'user'},
        }),
      ],
      sessionId: session as GenerateOptions['sessionId'],
    })) {
      assembler.push(chunk);
    }
    assert.deepEqual(assembler.finish, {kind: 'stop'});
    assert.equal(assembler.usage?.inputTokens, 10);
    return assembler
      .blocks()
      .map(block => (block.type === 'text' ? block.text : ''))
      .join('');
  };
  assert.equal(await call('session-run'), 'Hello');
  assert.equal(await call('session-host'), 'Hello');
  assert.deepEqual(fake.asked, [
    JSON.stringify('Hi from session-run.'),
    JSON.stringify('Hi from session-host.'),
  ]);

  const usage = async (): Promise<Array<Record<string, unknown>>> =>
    (
      await readFile(join(gateway.paths.models, 'usage.jsonl'), 'utf8').catch(
        () => '',
      )
    )
      .trim()
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as Record<string, unknown>);
  for (let tries = 0; (await usage()).length < 2 && tries < 100; tries++) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.deepEqual(
    // Each call's usage is appended as its response ends, in no set order.
    (await usage())
      .map(({user, run, provider, model, ended}) => ({
        user,
        run,
        provider,
        model,
        ended,
      }))
      .sort((a, b) => String(a.run).localeCompare(String(b.run))),
    [
      {
        user: 'ann',
        run: 'echo/session-run',
        provider: 'local',
        model: 'm1',
        ended: 'stop',
      },
      {
        user: 'ann',
        run: undefined,
        provider: 'local',
        model: 'm1',
        ended: 'stop',
      },
    ],
  );
});
