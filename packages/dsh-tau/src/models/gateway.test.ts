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
import {Agents, descriptors, Runs} from '@sleepymug/tau/rpc';
import {TestGateway} from '@sleepymug/fleet-gateway/testing';
import {echoHarness} from '../backend/echo.test.util.ts';
import {testBackend} from '../testing/index.ts';
import {FleetAdapter, ROUTE, runOfSession} from './adapter.ts';

/** Once `holds` holds, asked every 10 ms, for 5 s at most. */
async function until(holds: () => boolean): Promise<void> {
  for (let tries = 0; !holds(); tries++) {
    assert.ok(tries < 500, 'it never held');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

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
  const work = await mkdtemp(join(tmpdir(), 'dsh-tau-models-'));
  const backend = await testBackend({work});
  t.after(async () => {
    await backend.close();
    await rm(work, {recursive: true, force: true});
  });
  // The harness, served as a tau backend.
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

/**
 * How a scripted provider answers a call: with `Hello`, at once or after
 * `delayMs`; with an error, its status; with an error in its stream, as
 * Anthropic's mid-stream errors are, before any of its answer; or with
 * some of its answer, then the connection dropped, or held open, silent.
 */
type Scripted =
  | {hello: true; delayMs?: number}
  | {status: number}
  | {overloaded: true}
  | {partly: true; then: 'drop' | 'hold'};

/** A scripted OpenAI-compatible provider, each call answered as scripted. */
async function scriptedOpenAI(
  t: {after(fn: () => Promise<void>): void},
  script: Scripted[],
): Promise<{url: string; asked: () => number}> {
  let asked = 0;
  const chunk = (body: object): string =>
    `data: ${JSON.stringify({id: 'chat-1', object: 'chat.completion.chunk', created: 0, model: 'm1', ...body})}\n\n`;
  const text = (content: string): string =>
    chunk({choices: [{index: 0, delta: {role: 'assistant', content}}]});
  const answer = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    for await (const _ of req) {
      // The request is read whole first.
    }
    asked++;
    const scripted = script.shift() ?? {hello: true};
    if ('status' in scripted) {
      res.writeHead(scripted.status, {'content-type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'Service Unavailable'}}));
      return;
    }
    if ('hello' in scripted) {
      await new Promise(resolve => setTimeout(resolve, scripted.delayMs ?? 0));
    }
    res.writeHead(200, {'content-type': 'text/event-stream'});
    if ('overloaded' in scripted) {
      res.end(
        chunk({error: {message: 'Overloaded', type: 'overloaded_error'}}),
      );
      return;
    }
    if ('partly' in scripted) {
      res.write(text('Hel'));
      if (scripted.then === 'drop') {
        setTimeout(() => req.socket.destroy(), 50);
      }
      return;
    }
    res.write(text('Hello'));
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
  return {url: `http://127.0.0.1:${String(port)}/v1`, asked: () => asked};
}

test("through the gateway, dsh tries again only what the gateway could not: a provider's failure before its answer the gateway mends; one cut after some of it came is dsh's; one the gateway gave up on is not; the gateway's heartbeat keeps a slow provider's call alive; a gateway gone, mid-call or before its models' list, is dsh's", async t => {
  const fake = await scriptedOpenAI(t, [
    {overloaded: true},
    {hello: true},
    {partly: true, then: 'drop'},
    {status: 503},
    {status: 503},
    {hello: true, delayMs: 600},
    {partly: true, then: 'hold'},
  ]);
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
      retry: {retries: 1, delayMs: 1, maxDelayMs: 1000},
      heartbeatMs: 50,
    },
  });
  let closed = false;
  t.after(async () => {
    if (!closed) await gateway.close();
  });
  const ann = await gateway.client('ann');
  const adapter = new FleetAdapter({
    models: ann.models,
    runOf: () => undefined,
    images: () => undefined,
    log: () => {},
    idleMs: 300,
  });
  const call = async (): Promise<{
    text: string;
    finish: BlockAssembler['finish'];
  }> => {
    const assembler = new BlockAssembler();
    for await (const chunk of adapter.stream({
      provider: ROUTE,
      model: 'local/m1',
      messages: [
        createUserMessage({
          content: [{type: 'text', text: 'Hi.'}],
          source: {kind: 'user'},
        }),
      ],
    })) {
      assembler.push(chunk);
    }
    return {
      text: assembler
        .blocks()
        .map(block => (block.type === 'text' ? block.text : ''))
        .join(''),
      finish: assembler.finish,
    };
  };
  const policy = adapter.providerRetryPolicy();
  const triedAgain = (finish: BlockAssembler['finish']): boolean =>
    finish?.kind === 'error' &&
    policy.mode === 'normal' &&
    policy.retryableCodes.includes(finish.failure.code);

  // The overloaded provider is asked again by the gateway, dsh told nothing.
  assert.deepEqual(await call(), {text: 'Hello', finish: {kind: 'stop'}});
  assert.equal(fake.asked(), 2);

  const cut = await call();
  assert.equal(cut.finish?.kind, 'error');
  assert.equal(
    cut.finish?.kind === 'error' ? cut.finish.failure.code : undefined,
    'STREAM_CLOSED',
  );
  assert.ok(triedAgain(cut.finish));
  assert.equal(fake.asked(), 3);

  const gaveUp = await call();
  assert.deepEqual(
    gaveUp.finish?.kind === 'error'
      ? [gaveUp.finish.failure.code, gaveUp.finish.failure.status]
      : undefined,
    ['SERVER', 503],
  );
  assert.ok(!triedAgain(gaveUp.finish));
  assert.equal(fake.asked(), 5);

  // Silent for twice the route's idle time, but for the gateway's heartbeat.
  assert.deepEqual(await call(), {text: 'Hello', finish: {kind: 'stop'}});
  assert.equal(fake.asked(), 6);

  const gone = call();
  await until(() => fake.asked() === 7);
  closed = true;
  await gateway.close();
  const ended = await gone;
  assert.equal(
    ended.finish?.kind === 'error' ? ended.finish.failure.code : undefined,
    'TRANSPORT',
  );
  assert.ok(triedAgain(ended.finish));
  // With the gateway gone, its models' list cannot be had either.
  await assert.rejects(adapter.listModels(ROUTE), {code: 'TRANSPORT'});
});
