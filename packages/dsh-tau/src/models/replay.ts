/**
 * What the route `fleet` keeps of a response for a later request of the same
 * session (./adapter.ts): dsh keeps a message's text, reasoning and tool calls
 * itself, and lets an adapter keep, beside them, what its provider needs of the
 * response again, its replay state. The route keeps pi-ai's: the identity of
 * the gateway's model that answered, as the gateway's pi-ai names it, its API,
 * provider and id, by which pi-ai, at the gateway, knows a message of history
 * as its own model's, and so sends its signatures back; the response's id; and,
 * for each block, its signature, as pi-ai has it. Given back, the message is
 * pi-ai's assistant message again; a state this route cannot use, or that no
 * longer fits the message, makes the message one of another model's, as pi-ai
 * takes any, its thinking left for pi-ai to drop.
 * @module @sleepymug/dsh-arun/models/replay
 */

import type {
  AssistantMessage as PiAssistant,
  StopReason,
  ThinkingContent,
  TextContent,
  ToolCall,
} from '@earendil-works/pi-ai';
import type {
  AssistantMessage,
  ContentBlock,
  ReplayEnvelope,
} from '@deepseek-ai/dsh-llm';

/** The gateway's model, as its pi-ai names it. */
export interface ModelIdentity {
  readonly api: string;
  readonly provider: string;
  readonly id: string;
}

/** What the route keeps of a response. */
interface ReplayResponse {
  readonly kind: 'fleet';
  readonly version: 1;
  /** The route's id of the model, `<provider>/<model>`, as dsh names it. */
  readonly model: string;
  /** The gateway's model that answered. */
  readonly answered: ModelIdentity;
  readonly responseId?: string;
  readonly responseModel?: string;
  readonly providerThinkingLevel?: string;
  readonly stopReason: StopReason;
}

/** What the route keeps of a block, by its kind. */
type ReplayBlock =
  | {readonly type: 'text'; readonly textSignature?: string}
  | {
      readonly type: 'reasoning';
      readonly thinkingSignature?: string;
      readonly redacted?: boolean;
    }
  | {
      readonly type: 'tool-call';
      readonly thoughtSignature?: string;
      readonly namespace?: string;
    };

/**
 * The replay state of a response that ended well: the response's, and a block's
 * for each of the response's blocks, in their order, as the chunks give them.
 * @param model - the route's id of the model, as the request named it.
 */
export function replayOf(
  message: PiAssistant,
  model: string,
  answered: ModelIdentity,
): ReplayEnvelope {
  const response: ReplayResponse = {
    kind: 'fleet',
    version: 1,
    model,
    answered: {
      api: answered.api,
      provider: answered.provider,
      id: answered.id,
    },
    ...(message.responseId === undefined
      ? {}
      : {responseId: message.responseId}),
    ...(message.responseModel === undefined
      ? {}
      : {responseModel: message.responseModel}),
    ...(message.providerThinkingLevel === undefined
      ? {}
      : {providerThinkingLevel: message.providerThinkingLevel}),
    stopReason: message.stopReason,
  };
  return {
    response,
    blocks: message.content.map((block): ReplayBlock => {
      switch (block.type) {
        case 'text':
          return {
            type: 'text',
            ...(block.textSignature === undefined
              ? {}
              : {textSignature: block.textSignature}),
          };
        case 'thinking':
          return {
            type: 'reasoning',
            ...(block.thinkingSignature === undefined
              ? {}
              : {thinkingSignature: block.thinkingSignature}),
            ...(block.redacted === undefined ? {} : {redacted: block.redacted}),
          };
        case 'toolCall':
          return {
            type: 'tool-call',
            ...(block.thoughtSignature === undefined
              ? {}
              : {thoughtSignature: block.thoughtSignature}),
            ...(block.namespace === undefined
              ? {}
              : {namespace: block.namespace}),
          };
        default:
          throw new TypeError(
            `no pi-ai block ${JSON.stringify(block satisfies never)}`,
          );
      }
    }),
  };
}

/**
 * An earlier assistant message, as pi-ai has one: with its replay state, the
 * gateway's model's again, its signatures with it; or, without one, or with
 * one it cannot use, which `degraded` is told of, as another model's.
 */
export function piAssistantOf(
  message: AssistantMessage,
  degraded: (why: string) => void,
): PiAssistant {
  const state = message.source.replayState;
  if (state !== undefined) {
    try {
      return replayed(message, readReplay(state));
    } catch (error) {
      if (!(error instanceof ReplayError)) throw error;
      degraded(error.message);
    }
  }
  return foreign(message);
}

/** A replay state that cannot be used. */
class ReplayError extends Error {}

const STOP_REASONS: ReadonlySet<string> = new Set([
  'stop',
  'length',
  'toolUse',
  'error',
  'aborted',
]);

/** The route's replay state, checked, or a {@link ReplayError}. */
function readReplay(value: unknown): {
  response: ReplayResponse;
  blocks: readonly ReplayBlock[];
} {
  const fail = (why: string): never => {
    throw new ReplayError(`its replay state ${why}`);
  };
  const envelope = isRecord(value) ? value : fail('is no envelope');
  const response = isRecord(envelope['response'])
    ? envelope['response']
    : fail('has no response');
  if (response['kind'] !== 'fleet') fail("is not the route fleet's");
  if (response['version'] !== 1) {
    fail(`is of version ${String(response['version'])}`);
  }
  if (typeof response['model'] !== 'string') fail('names no model');
  const answered = isRecord(response['answered'])
    ? response['answered']
    : fail('names no model that answered');
  for (const key of ['api', 'provider', 'id']) {
    if (typeof answered[key] !== 'string' || answered[key] === '') {
      fail(`names no ${key} of the model that answered`);
    }
  }
  for (const key of ['responseId', 'responseModel', 'providerThinkingLevel']) {
    if (response[key] !== undefined && typeof response[key] !== 'string') {
      fail(`has a ${key} that is no string`);
    }
  }
  if (!STOP_REASONS.has(String(response['stopReason']))) {
    fail('has no stop reason');
  }
  const blocks = Array.isArray(envelope['blocks'])
    ? (envelope['blocks'] as unknown[])
    : fail('has no blocks');
  for (const [index, block] of blocks.entries()) {
    if (
      !isRecord(block) ||
      !['text', 'reasoning', 'tool-call'].includes(String(block['type']))
    ) {
      fail(`has block ${index} of no kind`);
    }
    const fields = block as Record<string, unknown>;
    for (const key of [
      'textSignature',
      'thinkingSignature',
      'thoughtSignature',
      'namespace',
    ]) {
      if (fields[key] !== undefined && typeof fields[key] !== 'string') {
        fail(`has block ${index} whose ${key} is no string`);
      }
    }
    if (
      fields['redacted'] !== undefined &&
      typeof fields['redacted'] !== 'boolean'
    ) {
      fail(`has block ${index} whose redacted is no boolean`);
    }
  }
  return {
    response: response as unknown as ReplayResponse,
    blocks: blocks as ReplayBlock[],
  };
}

/** A message with the replay state it was given, which must fit it. */
function replayed(
  message: AssistantMessage,
  {
    response,
    blocks,
  }: {response: ReplayResponse; blocks: readonly ReplayBlock[]},
): PiAssistant {
  if (response.model !== message.source.model) {
    throw new ReplayError(
      `is of model ${response.model}, not ${message.source.model}`,
    );
  }
  const content = message.content.filter(isReplayed);
  if (content.length !== message.content.length) {
    throw new ReplayError('is of a message with blocks pi-ai has not');
  }
  if (blocks.length !== content.length) {
    throw new ReplayError("has not a block for each of the message's");
  }
  return {
    role: 'assistant',
    content: content.map((block, index) => {
      const kept = blocks[index] as ReplayBlock;
      if (kept.type !== block.type) {
        throw new ReplayError(`has block ${index} of another kind`);
      }
      switch (block.type) {
        case 'text':
          return {
            type: 'text',
            text: block.text,
            ...(kept.type === 'text' && kept.textSignature !== undefined
              ? {textSignature: kept.textSignature}
              : {}),
          } satisfies TextContent;
        case 'reasoning':
          return {
            type: 'thinking',
            thinking: block.text,
            ...(kept.type === 'reasoning' &&
            kept.thinkingSignature !== undefined
              ? {thinkingSignature: kept.thinkingSignature}
              : {}),
            ...(kept.type === 'reasoning' && kept.redacted !== undefined
              ? {redacted: kept.redacted}
              : {}),
          } satisfies ThinkingContent;
        case 'tool-call':
          return {
            type: 'toolCall',
            id: block.id,
            name: block.name,
            arguments: argumentsOf(block.arguments),
            ...(kept.type === 'tool-call' && kept.thoughtSignature !== undefined
              ? {thoughtSignature: kept.thoughtSignature}
              : {}),
            ...(kept.type === 'tool-call' && kept.namespace !== undefined
              ? {namespace: kept.namespace}
              : {}),
          } satisfies ToolCall;
        default:
          throw new TypeError(
            `no replayed block ${JSON.stringify(block satisfies never)}`,
          );
      }
    }),
    api: response.answered.api,
    provider: response.answered.provider,
    model: response.answered.id,
    ...(response.responseId === undefined
      ? {}
      : {responseId: response.responseId}),
    ...(response.responseModel === undefined
      ? {}
      : {responseModel: response.responseModel}),
    ...(response.providerThinkingLevel === undefined
      ? {}
      : {providerThinkingLevel: response.providerThinkingLevel}),
    usage: noUsage(),
    stopReason: response.stopReason,
    timestamp: 0,
  };
}

/**
 * A message of another model's, or whose state is unusable, as pi-ai takes
 * one: its blocks without signatures, its model none of the gateway's, so that
 * pi-ai keeps its text and tool calls, and drops its thinking.
 */
function foreign(message: AssistantMessage): PiAssistant {
  const content: PiAssistant['content'] = [];
  for (const block of message.content) {
    switch (block.type) {
      case 'text':
        content.push({type: 'text', text: block.text});
        break;
      case 'reasoning':
        content.push({type: 'thinking', thinking: block.text});
        break;
      case 'tool-call':
        content.push({
          type: 'toolCall',
          id: block.id,
          name: block.name,
          arguments: argumentsOf(block.arguments),
        });
        break;
      default:
        break;
    }
  }
  return {
    role: 'assistant',
    content,
    api: 'dsh',
    provider: message.source.provider,
    model: message.source.model,
    usage: noUsage(),
    stopReason: content.some(block => block.type === 'toolCall')
      ? 'toolUse'
      : 'stop',
    timestamp: 0,
  };
}

/** Whether a block is one a replay state keeps. */
function isReplayed(
  block: ContentBlock,
): block is Extract<ContentBlock, {type: 'text' | 'reasoning' | 'tool-call'}> {
  return (
    block.type === 'text' ||
    block.type === 'reasoning' ||
    block.type === 'tool-call'
  );
}

/** A tool call's arguments, as pi-ai has them; `{}` for what is no object. */
function argumentsOf(raw: string): ToolCall['arguments'] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) return parsed as ToolCall['arguments'];
  } catch {
    // The model's malformed JSON, which its tool refuses.
  }
  return {};
}

/** The usage pi-ai's message of history has: none. */
function noUsage(): PiAssistant['usage'] {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: {input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
