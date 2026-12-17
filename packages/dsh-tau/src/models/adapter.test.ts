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
  StreamChunk,
} from '@deepseek-ai/dsh-llm';
import type {
  Context as PiContext,
  PiMessagesEvent,
} from '@earendil-works/pi-ai';
import type {ModelInfo} from '@sleepymug/fleet';
import {FleetAdapter, ROUTE, runOfSession} from './adapter.ts';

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

/**
 * The fake gateway's answer to a call: pi-messages events, streamed, or a
 * refusal before them; `hold`, events then a wait until the call is aborted.
 */
type Answer =
  | {events: PiMessagesEvent[]; hold?: boolean}
  | {
      status: number;
      statusText: string;
      error: {message: string; code: string};
    };

/** The route, over a fake gateway that answers each call as `answers` say. */
function route(
  answers: Answer[],
  {
    runs = {},
    images,
    logged = [],
    models = MODELS,
  }: {
    runs?: Record<string, string>;
    images?: AttachmentStore;
    logged?: string[];
    models?: ModelInfo[];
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
    if ('status' in answer) {
      return new Response(JSON.stringify({error: answer.error}), {
        status: answer.status,
        statusText: answer.statusText,
      });
    }
    const encoder = new TextEncoder();
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (const event of answer.events) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
            );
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
    models: {
      list: async () => models,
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
  const replayState = assembler.replayState;
  return {
    chunks,
    message: assembler.message({
      provider: ROUTE,
      model: options.model,
      ...(replayState === undefined ? {} : {replayState}),
    }),
  };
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
      [createSystemMessage('You are terse.'), user('Read a.txt.')],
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
      content: 'You are terse.',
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

test("each way a response ends is dsh's: out of tokens, nothing answered, a failure in the stream, and a refusal before it, each by its code", async () => {
  const text: PiMessagesEvent[] = [
    {type: 'start'},
    {type: 'text_start', contentIndex: 0},
    {type: 'text_end', contentIndex: 0, content: 'Partly'},
  ];
  const {adapter} = route([
    {events: [...text, {type: 'done', reason: 'length', usage: USAGE}]},
    {events: [{type: 'start'}, {type: 'done', reason: 'stop', usage: USAGE}]},
    {
      events: [
        {type: 'start'},
        {
          type: 'error',
          reason: 'error',
          usage: USAGE,
          errorMessage: '429 rate limit reached',
        },
      ],
    },
    {
      status: 400,
      statusText: 'Bad Request',
      error: {
        message: 'fleet: ann has no credential for anthropic',
        code: 'failed_precondition',
      },
    },
    {
      status: 403,
      statusText: 'Forbidden',
      error: {message: 'fleet: not your run', code: 'permission_denied'},
    },
  ]);
  const finishes: unknown[] = [];
  for (let call = 0; call < 5; call++) {
    const {chunks} = await streamed(
      adapter,
      request('anthropic/claude', [user('Hi.')]),
    );
    const finish = chunks.at(-1) as {
      reason: {kind: string; failure?: {code: string}};
      replayState?: unknown;
    };
    finishes.push([finish.reason.kind, finish.reason.failure?.code]);
  }
  assert.deepEqual(finishes, [
    ['max-tokens', undefined],
    ['error', 'EMPTY_RESPONSE'],
    ['error', 'RATE_LIMIT'],
    ['error', 'MISSING_CREDENTIAL'],
    ['error', 'AUTH'],
  ]);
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
