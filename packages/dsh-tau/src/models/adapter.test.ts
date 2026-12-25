import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {AttachmentStore} from '@deepseek-ai/dsh-attachment';
import {
  BlockAssembler,
  createDeveloperMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
  ReasoningEffortId,
  ToolCallId,
  userAgent,
} from '@deepseek-ai/dsh-llm';
import type {
  AssistantMessage,
  GenerateOptions,
  ImageBlock,
  LlmFailure,
  StreamChunk,
} from '@deepseek-ai/dsh-llm';
import type {
  Context as PiContext,
  PiMessagesEvent,
} from '@earendil-works/pi-ai';
import {Code, ConnectError} from '@connectrpc/connect';
import type {ModelInfo} from '@sleepymug/fleet';
import type {ModelFailure} from '@sleepymug/fleet-protocol/wire';
import {FleetAdapter, RETRY_POLICY, ROUTE, runOfSession} from './adapter.ts';

/** pi-ai's description of a model, as the gateway's `List` gives it. */
function described(
  provider: string,
  id: string,
  more: Record<string, unknown> = {},
): ModelInfo {
  return {
    id: `${provider}/${id}`,
    description: {
      id,
      name: `${provider} ${id}`,
      api: 'anthropic-messages',
      provider,
      baseUrl: 'https://api.example',
      reasoning: true,
      input: ['text', 'image'],
      cost: {input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75},
      contextWindow: 200000,
      maxTokens: 64000,
      ...more,
    },
  };
}

const MODELS: ModelInfo[] = [
  described('anthropic', 'claude', {
    thinkingLevelMap: {minimal: null, xhigh: 'xhigh'},
  }),
  described('local', 'small', {
    api: 'openai-completions',
    reasoning: false,
    input: ['text'],
    maxTokens: 16384,
    contextWindow: 32000,
  }),
  described('local', 'painter', {type: 'image'}),
];

/** A call the fake gateway got. */
interface Asked {
  url: string;
  headers: Record<string, string>;
  body: {
    model: string;
    context: PiContext;
    options: Record<string, unknown>;
  };
  signal: AbortSignal | undefined;
}

/** An event of the gateway's, the `error` that ends a failed call with why. */
type WireEvent =
  | PiMessagesEvent
  | (Extract<PiMessagesEvent, {type: 'error'}> & {failure: ModelFailure});

/**
 * The fake gateway's answer to a call: pi-messages events, streamed, then,
 * `hold`, a wait until the call is aborted; a refusal before them, its body
 * `error`, as the gateway's, or `body`, as of what stands before it; no
 * answer, the gateway not reached; or what `write` writes of its stream, as
 * it says, until it ends it, or cuts it, the connection dropped.
 */
type Answer =
  | {events: WireEvent[]; hold?: boolean}
  | {
      status: number;
      statusText: string;
      error?: {message: string; code: string};
      body?: string;
    }
  | {unreachable: true}
  | {
      write(stream: {
        send(text: string): void;
        end(): void;
        cut(): void;
      }): void | Promise<void>;
    };

/** An event's line of the gateway's stream. */
function line(event: WireEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

/** The route, over a fake gateway that answers each call as `answers` say. */
function route(
  answers: Answer[],
  {
    runs = {},
    images,
    logged = [],
    models = MODELS,
    list,
    idleMs,
  }: {
    runs?: Record<string, string>;
    images?: AttachmentStore;
    logged?: string[];
    models?: ModelInfo[];
    list?: (options?: {signal?: AbortSignal}) => Promise<ModelInfo[]>;
    idleMs?: number;
  } = {},
): {adapter: FleetAdapter; asked: Asked[]} {
  const asked: Asked[] = [];
  const fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const signal = init?.signal ?? undefined;
    asked.push({
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)) as Asked['body'],
      signal,
    });
    const answer = answers.shift();
    if (answer === undefined) throw new Error('the test gave no answer');
    if ('unreachable' in answer) {
      throw new TypeError('fetch failed', {
        cause: new Error('connect ECONNREFUSED fleet.sock'),
      });
    }
    if ('status' in answer) {
      return new Response(
        answer.body ?? JSON.stringify({error: answer.error}),
        {status: answer.status, statusText: answer.statusText},
      );
    }
    const encoder = new TextEncoder();
    if ('write' in answer) {
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            signal?.addEventListener('abort', () => {
              controller.error(signal.reason);
            });
            void answer.write({
              send: text => {
                controller.enqueue(encoder.encode(text));
              },
              end: () => {
                controller.close();
              },
              cut: () => {
                controller.error(new TypeError('terminated'));
              },
            });
          },
        }),
        {headers: {'content-type': 'text/event-stream'}},
      );
    }
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const event of answer.events) {
            controller.enqueue(encoder.encode(line(event)));
          }
          if (answer.hold !== true) {
            controller.close();
            return;
          }
          signal?.addEventListener('abort', () => {
            controller.error(signal.reason);
          });
        },
      }),
      {headers: {'content-type': 'text/event-stream'}},
    );
  };
  const adapter = new FleetAdapter({
    idleMs,
    models: {
      list: list ?? (async () => models),
      endpoint: {
        baseUrl: 'http://fleet/models',
        apiKey: 'token-1',
        fetch: fetch as typeof globalThis.fetch,
      },
    },
    runOf: runOfSession({
      runOf: session => (runs[session] === undefined ? undefined : session),
      harnessOf: session =>
        runs[session] === undefined
          ? undefined
          : {service: {name: runs[session]}},
    }),
    images: session =>
      images === undefined
        ? undefined
        : {
            store: images,
            access: ref =>
              runs[session ?? ''] === undefined
                ? {readonlyPath: `/host/${ref.attachmentId}`}
                : undefined,
          },
    log: message => {
      logged.push(message);
    },
  });
  return {adapter, asked};
}

const USAGE = {
  input: 100,
  output: 20,
  cacheRead: 30,
  cacheWrite: 0,
  reasoning: 5,
  totalTokens: 150,
  cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0},
};

/** A request of the route's model `model`. */
function request(
  model: string,
  messages: GenerateOptions['messages'],
  more: Partial<GenerateOptions> = {},
): GenerateOptions {
  return {provider: ROUTE, model, messages, ...more};
}

function user(text: string): ReturnType<typeof createUserMessage> {
  return createUserMessage({
    content: [{type: 'text', text}],
    source: {kind: 'user'},
  });
}

/** A call's chunks, and the assistant message dsh assembles from them. */
async function streamed(
  adapter: FleetAdapter,
  options: GenerateOptions,
): Promise<{chunks: StreamChunk[]; message: AssistantMessage}> {
  const chunks: StreamChunk[] = [];
  const assembler = new BlockAssembler();
  for await (const chunk of adapter.stream(options)) {
    chunks.push(chunk);
    assembler.push(chunk);
  }
  const source: Parameters<BlockAssembler['message']>[0] = {
    provider: ROUTE,
    model: options.model,
  };
  const {replayState} = assembler;
  if (replayState !== undefined) source.replayState = replayState;
  return {chunks, message: assembler.message(source)};
}

/** A response with thinking, text and a tool call, each signed. */
const SIGNED: PiMessagesEvent[] = [
  {type: 'start'},
  {type: 'thinking_start', contentIndex: 0},
  {type: 'thinking_delta', contentIndex: 0, delta: 'Let me '},
  {type: 'thinking_delta', contentIndex: 0, delta: 'look.'},
  {
    type: 'thinking_end',
    contentIndex: 0,
    content: 'Let me look.',
    contentSignature: 'sig-think',
  },
  {type: 'text_start', contentIndex: 1},
  {type: 'text_delta', contentIndex: 1, delta: 'Reading.'},
  {
    type: 'text_end',
    contentIndex: 1,
    content: 'Reading.',
    contentSignature: 'sig-text',
  },
  {type: 'toolcall_start', contentIndex: 2, id: 'call-1', toolName: 'read'},
  {type: 'toolcall_delta', contentIndex: 2, delta: '{"path":'},
  {type: 'toolcall_delta', contentIndex: 2, delta: '"a.txt"}'},
  {
    type: 'toolcall_end',
    contentIndex: 2,
    toolCall: {
      type: 'toolCall',
      id: 'call-1',
      name: 'read',
      arguments: {path: 'a.txt'},
      thoughtSignature: 'sig-tool',
    },
  },
  {type: 'done', reason: 'toolUse', usage: USAGE, responseId: 'resp-1'},
];

const TOOLS = [
  {
    name: 'read',
    description: 'Read a file.',
    parameters: {type: 'object', properties: {path: {type: 'string'}}},
  },
  {
    name: 'later',
    description: 'Loaded later.',
    parameters: {type: 'object'},
    deferLoading: true as const,
  },
];

test("the route's models are the gateway's chat models, by its ids, described from pi-ai's description of each", async () => {
  const {adapter} = route([]);
  assert.deepEqual(await adapter.listModels(ROUTE), [
    {
      provider: ROUTE,
      id: 'anthropic/claude',
      name: 'anthropic claude',
      inputModalities: ['text', 'image'],
    },
    {
      provider: ROUTE,
      id: 'local/small',
      name: 'local small',
      inputModalities: ['text'],
    },
  ]);
  assert.deepEqual(await adapter.resolveModel(ROUTE, 'anthropic/claude'), {
    provider: ROUTE,
    id: 'anthropic/claude',
    name: 'anthropic claude',
    inputModalities: ['text', 'image'],
    context: {contextWindow: 200000},
    defaultMaxTokens: 64000,
    reasoning: {
      efforts: ['off', 'low', 'medium', 'high', 'xhigh'].map(level => ({
        id: level,
        name: `${level.charAt(0).toUpperCase()}${level.slice(1)}`,
      })),
    },
  });
  assert.deepEqual(await adapter.resolveModel(ROUTE, 'local/small'), {
    provider: ROUTE,
    id: 'local/small',
    name: 'local small',
    inputModalities: ['text'],
    context: {contextWindow: 32000},
    defaultMaxTokens: 16384,
  });
  await assert.rejects(adapter.resolveModel(ROUTE, 'local/painter'), {
    code: 'UNKNOWN_MODEL',
  });
});

test("a call is pi-ai's conversation, sent with pi-ai's pi-messages client to the gateway, saying dsh's attribution and the run its session is of; its response comes back as dsh's chunks, its usage among them", async () => {
  const {adapter, asked} = route([{events: SIGNED}], {
    runs: {'session-1': 'taf'},
  });
  const {chunks, message} = await streamed(
    adapter,
    request(
      'anthropic/claude',
      [
        // dsh's system message has a block for each section of the prompt.
        {
          ...createSystemMessage(''),
          content: [
            {type: 'text', text: 'You are terse.\n'},
            {type: 'text', text: 'You work in a box.'},
          ],
        },
        user('Read a.txt.'),
      ],
      {
        tools: TOOLS,
        maxTokens: 4000,
        temperature: 0.5,
        reasoningEffort: ReasoningEffortId('high'),
        sessionId: 'session-1' as GenerateOptions['sessionId'],
      },
    ),
  );
  const [call] = asked;
  assert.equal(call?.url, 'http://fleet/models/messages');
  assert.equal(call?.headers['authorization'], 'Bearer token-1');
  assert.equal(call?.headers['user-agent'], userAgent());
  assert.equal(call?.headers['fleet-run'], 'taf/session-1');
  assert.equal(call?.body.model, 'anthropic/claude');
  assert.deepEqual(call?.body.options, {
    temperature: 0.5,
    maxTokens: 4000,
    reasoning: 'high',
    sessionId: 'session-1',
  });
  assert.deepEqual(call?.body.context.messages, [
    {
      role: 'system',
      content: 'You are terse.\n\nYou work in a box.',
      toolsAdded: [
        {
          name: 'read',
          description: 'Read a file.',
          parameters: TOOLS[0]?.parameters,
        },
      ],
      timestamp: 0,
    },
    {role: 'user', content: 'Read a.txt.', timestamp: 0},
  ]);

  assert.deepEqual(chunks.slice(0, 4), [
    {type: 'block-start', index: 0, blockType: 'reasoning'},
    {type: 'reasoning-delta', index: 0, text: 'Let me '},
    {type: 'reasoning-delta', index: 0, text: 'look.'},
    {
      type: 'block-end',
      index: 0,
      block: {type: 'reasoning', text: 'Let me look.'},
    },
  ]);
  assert.deepEqual(
    chunks.filter(chunk => chunk.type === 'tool-call-delta'),
    [
      {
        type: 'tool-call-delta',
        index: 2,
        id: 'call-1',
        name: 'read',
        argumentsDelta: '{"path":',
      },
      {
        type: 'tool-call-delta',
        index: 2,
        id: 'call-1',
        name: 'read',
        argumentsDelta: '"a.txt"}',
      },
    ],
  );
  assert.deepEqual(chunks.at(-2), {
    type: 'usage',
    usage: {
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 150,
      cacheReadTokens: 30,
      reasoningTokens: 5,
    },
  });
  assert.deepEqual((chunks.at(-1) as {reason: unknown}).reason, {
    kind: 'tool-calls',
  });
  assert.deepEqual(message.content, [
    {type: 'reasoning', text: 'Let me look.'},
    {type: 'text', text: 'Reading.'},
    {
      type: 'tool-call',
      id: 'call-1',
      name: 'read',
      arguments: '{"path":"a.txt"}',
    },
  ]);
});

test("an earlier answer of the route's goes back to the gateway's pi-ai as its model's own, its signatures and response id with it, and a tool's result after its call", async () => {
  const {adapter, asked} = route([
    {events: SIGNED},
    {
      events: [
        {type: 'start'},
        {type: 'text_start', contentIndex: 0},
        {type: 'text_end', contentIndex: 0, content: 'It says hi.'},
        {type: 'done', reason: 'stop', usage: USAGE},
      ],
    },
  ]);
  const first = user('Read a.txt.');
  const {message} = await streamed(
    adapter,
    request('anthropic/claude', [first], {tools: TOOLS}),
  );
  const result = createToolResultMessage({
    callId: ToolCallId('call-1'),
    content: [{type: 'text', text: 'hi'}],
    isError: false,
  });
  const {chunks} = await streamed(
    adapter,
    request('anthropic/claude', [first, message, result], {tools: TOOLS}),
  );
  assert.deepEqual((chunks.at(-1) as {reason: unknown}).reason, {
    kind: 'stop',
  });
  // After the leading system message, with the tools, and the user's.
  const [, , assistant, toolResult] = asked[1]?.body.context.messages ?? [];
  assert.deepEqual(assistant, {
    role: 'assistant',
    content: [
      {
        type: 'thinking',
        thinking: 'Let me look.',
        thinkingSignature: 'sig-think',
      },
      {type: 'text', text: 'Reading.', textSignature: 'sig-text'},
      {
        type: 'toolCall',
        id: 'call-1',
        name: 'read',
        arguments: {path: 'a.txt'},
        thoughtSignature: 'sig-tool',
      },
    ],
    api: 'anthropic-messages',
    provider: 'anthropic',
    model: 'claude',
    responseId: 'resp-1',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0},
    },
    stopReason: 'toolUse',
    timestamp: 0,
  });
  assert.deepEqual(toolResult, {
    role: 'toolResult',
    toolCallId: 'call-1',
    toolName: 'read',
    content: [{type: 'text', text: 'hi'}],
    isError: false,
    timestamp: 0,
  });
});

test("an earlier answer whose replay state the route cannot use goes as another model's, without its signatures, and the route says why", async () => {
  const logged: string[] = [];
  const {adapter, asked} = route([{events: SIGNED}, {events: SIGNED}], {
    logged,
  });
  const first = user('Read a.txt.');
  const {message} = await streamed(
    adapter,
    request('anthropic/claude', [first], {tools: TOOLS}),
  );
  const other = {
    ...message,
    source: {...message.source, replayState: {response: {kind: 'pi-ai'}}},
  };
  await streamed(
    adapter,
    request('anthropic/claude', [first, other], {tools: TOOLS}),
  );
  const assistant = asked[1]?.body.context.messages[2];
  assert.deepEqual(assistant?.role === 'assistant' && assistant.content, [
    {type: 'thinking', thinking: 'Let me look.'},
    {type: 'text', text: 'Reading.'},
    {type: 'toolCall', id: 'call-1', name: 'read', arguments: {path: 'a.txt'}},
  ]);
  assert.equal(assistant?.role === 'assistant' && assistant.api, 'dsh');
  assert.match(logged.join('\n'), /is not the route fleet's/u);
});

test("a request's images go as dsh's attachment store gives them, after the text dsh names each with; one offloaded, as its text; a run's session is told no host path", async () => {
  const image = (id: string): ImageBlock['attachment'] => ({
    attachmentId: id as ImageBlock['attachment']['attachmentId'],
    mediaType: 'image/png',
    bytes: 3,
    width: 4,
    height: 2,
    name: `${id}.png`,
  });
  const read: string[] = [];
  const store = {
    readImageRequest: async (ref: ImageBlock['attachment']) => {
      read.push(ref.attachmentId);
      return {
        attachment: ref,
        data: new Uint8Array([1, 2, 3]),
        mediaType: 'image/png',
        bytes: 3,
        width: 4,
        height: 2,
      };
    },
  } as unknown as AttachmentStore;
  const ended: PiMessagesEvent[] = [
    {type: 'start'},
    {type: 'text_start', contentIndex: 0},
    {type: 'text_end', contentIndex: 0, content: 'A square.'},
    {type: 'done', reason: 'stop', usage: USAGE},
  ];
  const {adapter, asked} = route([{events: ended}, {events: ended}], {
    images: store,
    runs: {'session-run': 'taf'},
  });
  const messages = [
    createUserMessage({
      content: [
        {type: 'text', text: 'What is this?'},
        {type: 'image', attachment: image('img-1')},
        {type: 'image', attachment: image('img-2'), offloaded: true},
      ],
      source: {kind: 'user'},
    }),
  ];
  await streamed(
    adapter,
    request('anthropic/claude', messages, {
      sessionId: 'session-host' as GenerateOptions['sessionId'],
    }),
  );
  assert.deepEqual(read, ['img-1']);
  const content = asked[0]?.body.context.messages[0]?.content as Array<{
    type: string;
    text?: string;
    data?: string;
    mimeType?: string;
  }>;
  assert.deepEqual(
    content.map(part => part.type),
    ['text', 'text', 'image', 'text'],
  );
  assert.match(content[1]?.text ?? '', /img-1/u);
  assert.match(content[1]?.text ?? '', /\/host\/img-1/u);
  assert.deepEqual(content[2], {
    type: 'image',
    data: Buffer.from([1, 2, 3]).toString('base64'),
    mimeType: 'image/png',
  });
  assert.match(content[3]?.text ?? '', /img-2/u);

  await streamed(
    adapter,
    request('anthropic/claude', messages, {
      sessionId: 'session-run' as GenerateOptions['sessionId'],
    }),
  );
  const inRun = asked[1]?.body.context.messages[0]?.content as Array<{
    text?: string;
  }>;
  assert.doesNotMatch(inRun[1]?.text ?? '', /\/host\//u);
});

/** How a call ended, its finish's kind and code, as dsh routes it. */
async function ending(
  adapter: FleetAdapter,
): Promise<{kind: string; failure?: LlmFailure}> {
  const {chunks} = await streamed(
    adapter,
    request('anthropic/claude', [user('Hi.')]),
  );
  const finish = chunks.at(-1);
  assert.equal(finish?.type, 'finish');
  return finish.reason as {kind: string; failure?: LlmFailure};
}

/** Whether dsh tries a failure of the route's again, as its policy says. */
function triedAgain(code: string | undefined): boolean {
  return (
    RETRY_POLICY.mode === 'normal' &&
    code !== undefined &&
    RETRY_POLICY.retryableCodes.includes(code)
  );
}

test("each way a response ends is dsh's: out of tokens, nothing answered, and each failure the gateway says, by its code, dsh trying again only one the gateway says may be, with what the provider said of it", async () => {
  const text: WireEvent[] = [
    {type: 'start'},
    {type: 'text_start', contentIndex: 0},
    {type: 'text_end', contentIndex: 0, content: 'Partly'},
  ];
  const failing = (failure: ModelFailure): Answer => ({
    events: [
      {type: 'start'},
      {
        type: 'error',
        reason: 'error',
        usage: USAGE,
        errorMessage: `the provider failed: ${failure.code}`,
        failure,
      },
    ],
  });
  const once = {retry: false, attempts: 1};
  const cases: Array<[Answer, string, string | undefined, boolean]> = [
    [
      {events: [...text, {type: 'done', reason: 'length', usage: USAGE}]},
      'max-tokens',
      undefined,
      false,
    ],
    [
      {events: [{type: 'start'}, {type: 'done', reason: 'stop', usage: USAGE}]},
      'error',
      'EMPTY_RESPONSE',
      true,
    ],
    [
      failing({code: 'unavailable', ...once, attempts: 6}),
      'error',
      'SERVER',
      false,
    ],
    [
      failing({code: 'deadline_exceeded', ...once, attempts: 6}),
      'error',
      'SERVER',
      false,
    ],
    [failing({code: 'internal', ...once}), 'error', 'SERVER', false],
    [
      failing({code: 'resource_exhausted', ...once}),
      'error',
      'RATE_LIMIT',
      false,
    ],
    [
      failing({code: 'resource_exhausted', reason: 'quota', ...once}),
      'error',
      'QUOTA',
      false,
    ],
    [
      failing({code: 'invalid_argument', reason: 'context_overflow', ...once}),
      'error',
      'CONTEXT_WINDOW_EXCEEDED',
      false,
    ],
    [
      failing({code: 'invalid_argument', ...once}),
      'error',
      'INVALID_REQUEST',
      false,
    ],
    [failing({code: 'not_found', ...once}), 'error', 'UNKNOWN_MODEL', false],
    [failing({code: 'unauthenticated', ...once}), 'error', 'AUTH', false],
    [failing({code: 'permission_denied', ...once}), 'error', 'AUTH', false],
    [failing({code: 'unknown', ...once}), 'error', 'UNKNOWN', false],
    [
      failing({code: 'unavailable', retry: true, attempts: 1}),
      'error',
      'STREAM_CLOSED',
      true,
    ],
    [
      failing({code: 'deadline_exceeded', retry: true, attempts: 1}),
      'error',
      'TIMEOUT',
      true,
    ],
  ];
  const {adapter} = route(cases.map(([answer]) => answer));
  for (const [, kind, code, again] of cases) {
    const reason = await ending(adapter);
    assert.deepEqual([reason.kind, reason.failure?.code], [kind, code]);
    assert.equal(triedAgain(code), again, String(code));
  }

  const {adapter: limited} = route([
    failing({
      code: 'resource_exhausted',
      retry: false,
      status: 429,
      retryAfterMs: 120000,
      requestId: 'req-9',
      attempts: 1,
    }),
  ]);
  assert.deepEqual((await ending(limited)).failure, {
    message: 'the provider failed: resource_exhausted',
    code: 'RATE_LIMIT',
    status: 429,
    providerRetryAfterMs: 120000,
    requestId: 'req-9',
  });
});

test("a refusal before the stream is dsh's by the gateway's code, or, said by what stands before the gateway, by its status", async () => {
  const refusal = (status: number, code: string): Answer => ({
    status,
    statusText: 'Refused',
    error: {message: `fleet: refused, ${code}`, code},
  });
  const cases: Array<[Answer, string, boolean]> = [
    [refusal(400, 'failed_precondition'), 'MISSING_CREDENTIAL', false],
    [refusal(403, 'permission_denied'), 'AUTH', false],
    [refusal(401, 'unauthenticated'), 'AUTH', false],
    [refusal(404, 'not_found'), 'UNKNOWN_MODEL', false],
    [refusal(400, 'invalid_argument'), 'INVALID_REQUEST', false],
    [refusal(500, 'internal'), 'SERVER', false],
    [
      {status: 502, statusText: 'Bad Gateway', body: '<html>502</html>'},
      'TRANSPORT',
      true,
    ],
  ];
  const {adapter} = route(cases.map(([answer]) => answer));
  for (const [, code, again] of cases) {
    const reason = await ending(adapter);
    assert.deepEqual([reason.kind, reason.failure?.code], ['error', code]);
    assert.equal(triedAgain(code), again, code);
  }
});

test("what becomes of the connection to the gateway is dsh's to try again: one that cannot be made, one cut mid-stream, a stream ended without its last event, one silent past the idle time; what is no pi-messages is not", async () => {
  const begun = [
    line({type: 'start'}),
    line({type: 'text_start', contentIndex: 0}),
    line({type: 'text_delta', contentIndex: 0, delta: 'Part'}),
  ].join('');
  const cases: Array<[Answer, string, boolean]> = [
    [{unreachable: true}, 'TRANSPORT', true],
    [
      {
        write: stream => {
          stream.send(begun);
          stream.cut();
        },
      },
      'TRANSPORT',
      true,
    ],
    [
      {
        write: stream => {
          stream.send(begun);
          stream.end();
        },
      },
      'STREAM_CLOSED',
      true,
    ],
    [
      {
        write: stream => {
          stream.send(begun);
        },
      },
      'TIMEOUT',
      true,
    ],
    [
      {
        write: stream => {
          stream.send('data: {"type": "text_st\n\n');
        },
      },
      'MALFORMED_RESPONSE',
      false,
    ],
  ];
  const {adapter, asked} = route(
    cases.map(([answer]) => answer),
    {idleMs: 200},
  );
  for (const [, code, again] of cases) {
    const reason = await ending(adapter);
    assert.deepEqual([reason.kind, reason.failure?.code], ['error', code]);
    assert.equal(triedAgain(code), again, code);
  }
  // The silent one was given up.
  assert.equal(asked[3]?.signal?.aborted, true);
});

test("the gateway's heartbeat keeps a call that waits alive past the idle time", async () => {
  const {adapter} = route(
    [
      {
        write: async stream => {
          for (let beat = 0; beat < 8; beat++) {
            stream.send(':\n\n');
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          for (const event of SIGNED) {
            stream.send(line(event));
          }
          stream.end();
        },
      },
    ],
    {idleMs: 200},
  );
  assert.deepEqual((await ending(adapter)).kind, 'tool-calls');
});

test("a caller slow to read a response the gateway ended is no silence of the gateway's: its failure is as the gateway said", async () => {
  const {adapter} = route(
    [
      {
        events: [
          {type: 'start'},
          {
            type: 'error',
            reason: 'error',
            usage: USAGE,
            errorMessage: 'the provider refused the credential',
            failure: {code: 'unauthenticated', retry: false, attempts: 1},
          },
        ],
      },
    ],
    {idleMs: 100},
  );
  const chunks: StreamChunk[] = [];
  for await (const chunk of adapter.stream(
    request('anthropic/claude', [user('Hi.')]),
  )) {
    // Read slower than the idle time.
    await new Promise(resolve => setTimeout(resolve, 150));
    chunks.push(chunk);
  }
  const finish = chunks.at(-1);
  assert.equal(finish?.type, 'finish');
  assert.equal(
    finish.reason.kind === 'error' ? finish.reason.failure.code : undefined,
    'AUTH',
  );
});

test("the route's models, when the gateway gives none, fail as dsh routes why: a gateway not reached, one silent past the idle time, one that refuses dsh's user", async t => {
  // As a call's connection does: the idle time's timer, which keeps no process
  // alive, would else end the test on Node 22.
  const alive = setInterval(() => {}, 60_000);
  t.after(() => {
    clearInterval(alive);
  });
  const failing = (list: () => Promise<ModelInfo[]>) =>
    route([], {list, idleMs: 100}).adapter.listModels(ROUTE);
  await assert.rejects(
    failing(async () => {
      throw new ConnectError('connect ECONNREFUSED', Code.Unavailable);
    }),
    {code: 'TRANSPORT'},
  );
  await assert.rejects(
    failing(async () => {
      throw new ConnectError('no token', Code.Unauthenticated);
    }),
    {code: 'AUTH'},
  );
  let given: AbortSignal | undefined;
  await assert.rejects(
    route([], {
      list: ({signal} = {}) =>
        new Promise((_, reject) => {
          given = signal;
          signal?.addEventListener('abort', () => {
            reject(new ConnectError('the call was given up', Code.Canceled));
          });
        }),
      idleMs: 100,
    }).adapter.listModels(ROUTE),
    {code: 'TIMEOUT'},
  );
  assert.equal(given?.aborted, true);
});

test("a call aborted while its response streams gives the gateway's call up, and ends aborted", async () => {
  const {adapter, asked} = route([
    {
      events: [
        {type: 'start'},
        {type: 'text_start', contentIndex: 0},
        {type: 'text_delta', contentIndex: 0, delta: 'Thinking about'},
      ],
      hold: true,
    },
  ]);
  const abort = new AbortController();
  const chunks: StreamChunk[] = [];
  for await (const chunk of adapter.stream(
    request('anthropic/claude', [user('Hi.')], {signal: abort.signal}),
  )) {
    chunks.push(chunk);
    if (chunk.type === 'text-delta') abort.abort();
  }
  assert.equal(asked[0]?.signal?.aborted, true);
  const finish = chunks.at(-1) as {reason: {kind: string}};
  assert.equal(finish.reason.kind, 'aborted');
});

test("a model takes the updates mid-conversation its compatibility settings say, as dsh's own pi-ai route has them; a system prompt changed, and tools added and removed, go in place, with a tool active from the start for Anthropic's messages whose tools are all loaded later", async () => {
  const midConvo = {supportsMidConvoSystemMessages: true};
  const models = [
    described('anthropic', 'claude', {
      compat: {...midConvo, supportsMidConvoToolChanges: true},
    }),
    described('anthropic', 'prompt-only', {compat: midConvo}),
    described('local', 'completions', {
      api: 'openai-completions',
      compat: {...midConvo, supportsMidConvoToolAdditions: true},
    }),
    described('openai', 'responses', {
      api: 'openai-responses',
      compat: {...midConvo, supportsToolSearch: true},
    }),
    described('google', 'gemini', {
      api: 'google-generative-ai',
      compat: midConvo,
    }),
    described('local', 'plain', {api: 'openai-completions'}),
  ];
  const {adapter, asked} = route(
    [
      {
        events: [
          {type: 'start'},
          {type: 'text_start', contentIndex: 0},
          {type: 'text_end', contentIndex: 0, content: 'Done.'},
          {type: 'done', reason: 'stop', usage: USAGE},
        ],
      },
    ],
    {models},
  );
  const updates = await Promise.all(
    models.map(async ({id}) => {
      const {systemPromptUpdate, toolUpdate} = await adapter.resolveModel(
        ROUTE,
        id,
      );
      return [id, systemPromptUpdate, toolUpdate];
    }),
  );
  assert.deepEqual(updates, [
    ['anthropic/claude', 'in-history', 'in-history'],
    ['anthropic/prompt-only', 'in-history', undefined],
    ['local/completions', 'in-history', 'addition-only'],
    ['openai/responses', 'in-history', 'addition-only'],
    ['google/gemini', 'in-history', undefined],
    ['local/plain', undefined, undefined],
  ]);

  const later = TOOLS[1] as (typeof TOOLS)[number];
  await streamed(
    adapter,
    request(
      'anthropic/claude',
      [
        createSystemMessage('You are terse.'),
        user('Hi.'),
        createDeveloperMessage({
          content: [{type: 'tool-addition', toolName: 'later'}],
          source: {kind: 'user'},
        }),
        createSystemMessage('You are terse, and loaded a tool.'),
        user('Use it.'),
      ],
      {tools: [later]},
    ),
  );
  assert.deepEqual(asked[0]?.body.context.messages, [
    {
      role: 'system',
      content: 'You are terse.',
      toolsAdded: [
        {
          name: 'DeferredToolPlaceholder',
          description:
            'Reserved placeholder that keeps deferred tool loading active; never call this tool.',
          parameters: {type: 'object', properties: {}},
        },
      ],
      timestamp: 0,
    },
    {role: 'user', content: 'Hi.', timestamp: 0},
    {
      role: 'system',
      content: [],
      timestamp: 0,
      toolsAdded: [
        {
          name: 'later',
          description: 'Loaded later.',
          parameters: {type: 'object'},
        },
      ],
    },
    {
      role: 'system',
      content: 'You are terse, and loaded a tool.',
      timestamp: 0,
    },
    {role: 'user', content: 'Use it.', timestamp: 0},
  ]);
});
