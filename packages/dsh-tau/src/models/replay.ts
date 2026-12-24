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
 * @module @sleepymug/dsh-tau/models/replay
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

/** What names a response, as pi-ai has it, each where its provider said it. */
interface ResponseNames {
  responseId?: string;
  responseModel?: string;
  providerThinkingLevel?: string;
}

/** What the route keeps of a response. */
interface ReplayResponse extends Readonly<ResponseNames> {
  readonly kind: 'fleet';
  readonly version: 1;
  /** The route's id of the model, `<provider>/<model>`, as dsh names it. */
  readonly model: string;
  /** The gateway's model that answered. */
  readonly answered: ModelIdentity;
  readonly stopReason: StopReason;
}

interface ReplayText {
  type: 'text';
  textSignature?: string;
}

interface ReplayReasoning {
  type: 'reasoning';
  thinkingSignature?: string;
  redacted?: boolean;
}

interface ReplayToolCall {
  type: 'tool-call';
  thoughtSignature?: string;
  namespace?: string;
}

/** What the route keeps of a block, by its kind. */
type ReplayBlock = ReplayText | ReplayReasoning | ReplayToolCall;

/** What the route keeps, checked. */
interface Replay {
  readonly response: ReplayResponse;
  readonly blocks: readonly ReplayBlock[];
}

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
    ...namesOf(message),
    stopReason: message.stopReason,
  };
  return {response, blocks: message.content.map(replayBlockOf)};
}

/** The names a response has, and no key for one it has not. */
function namesOf(response: Readonly<ResponseNames>): ResponseNames {
  const {responseId, responseModel, providerThinkingLevel} = response;
  const names: ResponseNames = {};
  if (responseId !== undefined) names.responseId = responseId;
  if (responseModel !== undefined) names.responseModel = responseModel;
  if (providerThinkingLevel !== undefined) {
    names.providerThinkingLevel = providerThinkingLevel;
  }
  return names;
}

/** What the route keeps of a block of a response. */
function replayBlockOf(block: PiAssistant['content'][number]): ReplayBlock {
  switch (block.type) {
    case 'text': {
      const {textSignature} = block;
      const kept: ReplayText = {type: 'text'};
      if (textSignature !== undefined) kept.textSignature = textSignature;
      return kept;
    }
    case 'thinking': {
      const {thinkingSignature, redacted} = block;
      const kept: ReplayReasoning = {type: 'reasoning'};
      if (thinkingSignature !== undefined) {
        kept.thinkingSignature = thinkingSignature;
      }
      if (redacted !== undefined) kept.redacted = redacted;
      return kept;
    }
    case 'toolCall': {
      const {thoughtSignature, namespace} = block;
      const kept: ReplayToolCall = {type: 'tool-call'};
      if (thoughtSignature !== undefined) {
        kept.thoughtSignature = thoughtSignature;
      }
      if (namespace !== undefined) kept.namespace = namespace;
      return kept;
    }
    default:
      throw new TypeError(
        `no pi-ai block ${JSON.stringify(block satisfies never)}`,
      );
  }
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

const REPLAY_TYPES: ReadonlySet<string> = new Set([
  'text',
  'reasoning',
  'tool-call',
] satisfies Array<ReplayBlock['type']>);

/** The route's replay state, checked, or a {@link ReplayError}. */
function readReplay(value: unknown): Replay {
  if (!isRecord(value)) unusable('is no envelope');
  const response = readResponse(value['response']);
  const blocks: unknown = value['blocks'];
  if (!Array.isArray(blocks)) unusable('has no blocks');
  for (const [index, block] of blocks.entries()) {
    checkBlock(block, index);
  }
  return {response, blocks: blocks as ReplayBlock[]};
}

function readResponse(response: unknown): ReplayResponse {
  if (!isRecord(response)) unusable('has no response');
  if (response['kind'] !== 'fleet') unusable("is not the route fleet's");
  if (response['version'] !== 1) {
    unusable(`is of version ${String(response['version'])}`);
  }
  if (typeof response['model'] !== 'string') unusable('names no model');
  const answered = response['answered'];
  if (!isRecord(answered)) unusable('names no model that answered');
  for (const key of ['api', 'provider', 'id']) {
    if (typeof answered[key] !== 'string' || answered[key] === '') {
      unusable(`names no ${key} of the model that answered`);
    }
  }
  for (const key of ['responseId', 'responseModel', 'providerThinkingLevel']) {
    if (!isStringOrNone(response[key])) {
      unusable(`has a ${key} that is no string`);
    }
  }
  if (!STOP_REASONS.has(String(response['stopReason']))) {
    unusable('has no stop reason');
  }
  return response as unknown as ReplayResponse;
}

function checkBlock(block: unknown, index: number): void {
  if (!isRecord(block) || !REPLAY_TYPES.has(String(block['type']))) {
    unusable(`has block ${index} of no kind`);
  }
  for (const key of [
    'textSignature',
    'thinkingSignature',
    'thoughtSignature',
    'namespace',
  ]) {
    if (!isStringOrNone(block[key])) {
      unusable(`has block ${index} whose ${key} is no string`);
    }
  }
  const redacted = block['redacted'];
  if (redacted !== undefined && typeof redacted !== 'boolean') {
    unusable(`has block ${index} whose redacted is no boolean`);
  }
}

function isStringOrNone(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string';
}

/** Fail, a message's replay state being of no use, as `why` says. */
function unusable(why: string): never {
  throw new ReplayError(`its replay state ${why}`);
}

/** A message with the replay state it was given, which must fit it. */
function replayed(
  message: AssistantMessage,
  {response, blocks}: Replay,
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
      return piBlockOf(block, kept);
    }),
    api: response.answered.api,
    provider: response.answered.provider,
    model: response.answered.id,
    ...namesOf(response),
    usage: noUsage(),
    stopReason: response.stopReason,
    timestamp: 0,
  };
}

/** A block, with what was kept of it, `kept`, which is of its kind. */
function piBlockOf(
  block: ReplayedBlock,
  kept: ReplayBlock,
): PiAssistant['content'][number] {
  switch (block.type) {
    case 'text': {
      const {textSignature} = kept as ReplayText;
      const text: TextContent = {type: 'text', text: block.text};
      if (textSignature !== undefined) text.textSignature = textSignature;
      return text;
    }
    case 'reasoning': {
      const {thinkingSignature, redacted} = kept as ReplayReasoning;
      const thinking: ThinkingContent = {
        type: 'thinking',
        thinking: block.text,
      };
      if (thinkingSignature !== undefined) {
        thinking.thinkingSignature = thinkingSignature;
      }
      if (redacted !== undefined) thinking.redacted = redacted;
      return thinking;
    }
    case 'tool-call': {
      const {thoughtSignature, namespace} = kept as ReplayToolCall;
      const call: ToolCall = {
        type: 'toolCall',
        id: block.id,
        name: block.name,
        arguments: argumentsOf(block.arguments),
      };
      if (thoughtSignature !== undefined) {
        call.thoughtSignature = thoughtSignature;
      }
      if (namespace !== undefined) call.namespace = namespace;
      return call;
    }
    default:
      throw new TypeError(
        `no replayed block ${JSON.stringify(block satisfies never)}`,
      );
  }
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

/** A block a replay state keeps. */
type ReplayedBlock = Extract<ContentBlock, {type: ReplayBlock['type']}>;

function isReplayed(block: ContentBlock): block is ReplayedBlock {
  return REPLAY_TYPES.has(block.type);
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
