/**
 * A response of the gateway's, as pi-ai's pi-messages client gives its events,
 * as dsh's stream chunks, for the route `fleet` (./adapter.ts): each block's
 * start, deltas and end, a tool call's arguments as their raw JSON; then its
 * usage, and how it ended, with the replay state of one that ended well
 * (./replay.ts). pi-ai ends a response that failed with an event, never by
 * throwing, which is a finish that failed, its code as dsh routes it, read
 * from what the route saw of its exchange with the gateway ({@link
 * Exchanged}), never from what a failure's message says: the gateway's own
 * account of a failure of its provider, or its refusal, or what became of
 * the connection to it.
 * @module @sleepymug/dsh-tau/models/stream
 */

import {
  CONTEXT_WINDOW_EXCEEDED_CODE,
  EMPTY_RESPONSE_CODE,
  LlmError,
  ProviderRequestId,
  QUOTA_EXCEEDED_CODE,
  ToolCallId,
} from '@deepseek-ai/dsh-llm';
import type {
  FinishReason,
  LlmFailure,
  StreamChunk,
  TokenUsage,
} from '@deepseek-ai/dsh-llm';
import type {
  AssistantMessage as PiAssistant,
  AssistantMessageEvent,
  Usage,
} from '@earendil-works/pi-ai';
import {isContextOverflow} from '@earendil-works/pi-ai/utils/overflow';
import type {ModelFailure} from '@sleepymug/fleet-protocol/wire';
import {type ModelIdentity, replayOf} from './replay.ts';

/**
 * What the route saw of a call's exchange with the gateway, beside the
 * response's events, as it stands when the response ends.
 */
export interface Exchanged {
  /** Whether the call's caller gave it up. */
  readonly aborted: boolean;
  /**
   * Whether the gateway said nothing, not even its heartbeat, for the route's
   * idle time, and the call was given up.
   */
  readonly stalled: boolean;
  /**
   * The gateway's refusal of the call, before its stream: its HTTP status,
   * and its code, a Connect code's name, if it said one, as the gateway says
   * its own refusals.
   */
  readonly refused?: {readonly status: number; readonly code?: string};
  /** Why the gateway said the call failed, on the event that ended it. */
  readonly failure?: ModelFailure;
  /**
   * Whether the connection to the gateway failed, before its answer or while
   * its stream was read.
   */
  readonly broken: boolean;
  /** Whether the gateway's stream ended, as a stream does, its end read. */
  readonly ended: boolean;
}

/** No more seen than the events: a response read from no exchange. */
const NOTHING_SEEN: Exchanged = {
  aborted: false,
  stalled: false,
  broken: false,
  ended: true,
};

/** The model a response is of. */
export interface Answering {
  /** The route's id of it, `<provider>/<model>`, as the request named it. */
  readonly model: string;
  /** The gateway's model, as its pi-ai names it. */
  readonly answered: ModelIdentity;
  /** Its context window, by which a response that overflowed it is known. */
  readonly contextWindow: number;
}

/**
 * A response's events as dsh's chunks, ending with its usage and its finish.
 * @param exchanged - what the route saw of the exchange, asked once the
 *     response failed.
 * @throws LlmError `STREAM_CLOSED` for events that end without an end.
 */
export async function* chunksOf(
  events: AsyncIterable<AssistantMessageEvent>,
  model: Answering,
  exchanged: () => Exchanged = () => NOTHING_SEEN,
): AsyncGenerator<StreamChunk> {
  for await (const event of events) {
    switch (event.type) {
      case 'start':
        break;
      case 'done':
        yield {type: 'usage', usage: usageOf(event.message.usage)};
        yield finishOf(event.message, model);
        return;
      case 'error':
        yield {type: 'usage', usage: usageOf(event.error.usage)};
        yield {type: 'finish', reason: failedWith(event.error, exchanged())};
        return;
      default:
        yield blockChunkOf(event);
    }
  }
  throw new LlmError(
    'the route fleet: the response ended without its end',
    'STREAM_CLOSED',
  );
}

/** An event of a block's: its start, a piece of it, or its end. */
type BlockEvent = Exclude<
  AssistantMessageEvent,
  {type: 'start' | 'done' | 'error'}
>;

/** An event of a block's, as dsh's chunk. */
function blockChunkOf(event: BlockEvent): StreamChunk {
  const index = event.contentIndex;
  switch (event.type) {
    case 'text_start':
      return {type: 'block-start', index, blockType: 'text'};
    case 'text_delta':
      return {type: 'text-delta', index, text: event.delta};
    case 'text_end':
      return {
        type: 'block-end',
        index,
        block: {type: 'text', text: event.content},
      };
    case 'thinking_start':
      return {type: 'block-start', index, blockType: 'reasoning'};
    case 'thinking_delta':
      return {type: 'reasoning-delta', index, text: event.delta};
    case 'thinking_end':
      return {
        type: 'block-end',
        index,
        block: {type: 'reasoning', text: event.content},
      };
    case 'toolcall_start':
      return {type: 'block-start', index, blockType: 'tool-call'};
    case 'toolcall_delta':
      return toolCallDeltaOf(event);
    case 'toolcall_end':
      return {
        type: 'block-end',
        index,
        block: {
          type: 'tool-call',
          id: ToolCallId(event.toolCall.id),
          name: event.toolCall.name,
          arguments: JSON.stringify(event.toolCall.arguments),
        },
      };
    default:
      throw new TypeError(
        `no pi-ai event ${JSON.stringify(event satisfies never)}`,
      );
  }
}

/** A piece of a tool call's arguments, with its name once it is known. */
function toolCallDeltaOf(
  event: Extract<BlockEvent, {type: 'toolcall_delta'}>,
): StreamChunk {
  const block = event.partial.content[event.contentIndex];
  const call = block?.type === 'toolCall' ? block : undefined;
  const chunk: Extract<StreamChunk, {type: 'tool-call-delta'}> = {
    type: 'tool-call-delta',
    index: event.contentIndex,
    id: ToolCallId(call === undefined ? '' : call.id),
    argumentsDelta: event.delta,
  };
  if (call !== undefined && call.name !== '') chunk.name = call.name;
  return chunk;
}

/** The end of a response that did not fail, or that dsh calls a failure. */
function finishOf(message: PiAssistant, model: Answering): StreamChunk {
  const reason = endedWith(message, model.contextWindow);
  if (reason.kind === 'error') return {type: 'finish', reason};
  const replayState = replayOf(message, model.model, model.answered);
  return {type: 'finish', reason, replayState};
}

/**
 * pi-ai's usage, as dsh counts it: its input, which pi-ai counts without what
 * was read from or written to a cache, those, and its output, the reasoning in
 * it.
 */
export function usageOf(usage: Usage): TokenUsage {
  const {cacheRead, cacheWrite, reasoning} = usage;
  const counted: TokenUsage = {
    inputTokens: usage.input,
    outputTokens: usage.output,
    totalTokens: usage.totalTokens,
  };
  if (cacheRead > 0) counted.cacheReadTokens = cacheRead;
  if (cacheWrite > 0) counted.cacheWriteTokens = cacheWrite;
  if (reasoning !== undefined && reasoning !== 0) {
    counted.reasoningTokens = reasoning;
  }
  return counted;
}

/**
 * How a response that ended well ended, as dsh has it: one with nothing in
 * it, `EMPTY_RESPONSE`, and one pi-ai says overflowed the model's context
 * window, as a provider that takes too long a request without a word does,
 * `CONTEXT_WINDOW_EXCEEDED`, failures.
 */
function endedWith(message: PiAssistant, contextWindow: number): FinishReason {
  if (isContextOverflow(message, contextWindow)) {
    return failed({
      message: `the model ${message.model} was given more than its context window`,
      code: CONTEXT_WINDOW_EXCEEDED_CODE,
    });
  }
  switch (message.stopReason) {
    case 'length':
      return {kind: 'max-tokens'};
    case 'toolUse':
      return {kind: 'tool-calls'};
    case 'stop':
      return message.content.length === 0
        ? failed({
            message: `the model ${message.model} answered nothing`,
            code: EMPTY_RESPONSE_CODE,
          })
        : {kind: 'stop'};
    default:
      return failed({
        message: `the model ${message.model} ended ${message.stopReason}`,
        code: 'UNKNOWN',
      });
  }
}

/**
 * How a response that failed ended, as dsh has it, by what the route saw of
 * its exchange, the first that holds: given up by its caller, aborted; the
 * gateway silent past the idle time, `TIMEOUT`; a failure the gateway said,
 * by {@link codeOfFailure}; a refusal, by {@link codeOfRefusal}; the
 * connection to the gateway failed, `TRANSPORT`; the gateway's stream ended
 * without its last event, `STREAM_CLOSED`; else what the gateway sent was no
 * pi-messages, `MALFORMED_RESPONSE`.
 */
function failedWith(message: PiAssistant, exchanged: Exchanged): FinishReason {
  const text = message.errorMessage ?? 'the call failed';
  if (exchanged.aborted) {
    return {kind: 'aborted', failure: {message: text, code: 'ABORTED'}};
  }
  if (exchanged.stalled) {
    return failed({
      message:
        'the route fleet: the gateway said nothing for too long, and the call was given up',
      code: 'TIMEOUT',
    });
  }
  const {failure, refused} = exchanged;
  if (failure !== undefined) return failed(saidFailure(text, failure));
  if (refused !== undefined) {
    return failed({message: text, code: codeOfRefusal(refused)});
  }
  if (exchanged.broken) return failed({message: text, code: 'TRANSPORT'});
  return failed({
    message: text,
    code: exchanged.ended ? 'STREAM_CLOSED' : 'MALFORMED_RESPONSE',
  });
}

/** A failure the gateway said, with what its provider said of it. */
function saidFailure(message: string, failure: ModelFailure): LlmFailure {
  const {status, retryAfterMs, requestId} = failure;
  const said: {-readonly [K in keyof LlmFailure]: LlmFailure[K]} = {
    message,
    code: codeOfFailure(failure),
  };
  if (status !== undefined) said.status = status;
  if (retryAfterMs !== undefined) said.providerRetryAfterMs = retryAfterMs;
  if (requestId !== undefined) said.requestId = ProviderRequestId(requestId);
  return said;
}

/** A response that failed so. */
function failed(failure: LlmFailure): FinishReason {
  return {kind: 'error', failure};
}

/**
 * The code dsh routes a failure the gateway said by: one the gateway says its
 * caller may try again, as some of its response had come, `TIMEOUT` for a
 * silence, else `STREAM_CLOSED`, a response cut short, both of which the
 * route tries again (./adapter.ts); else one the gateway tried again itself,
 * or that trying again cannot mend, by its code, each one the route does not
 * try again, so that its tries and the gateway's never multiply: `AUTH`,
 * `QUOTA`, `RATE_LIMIT`, `CONTEXT_WINDOW_EXCEEDED`, `INVALID_REQUEST`,
 * `UNKNOWN_MODEL`, `SERVER` for a provider, or the gateway, that failed, or
 * fell silent, after all the gateway's tries, and `UNKNOWN`.
 */
export function codeOfFailure(failure: ModelFailure): string {
  if (failure.retry) {
    return failure.code === 'deadline_exceeded' ? 'TIMEOUT' : 'STREAM_CLOSED';
  }
  switch (failure.code) {
    case 'unauthenticated':
    case 'permission_denied':
      return 'AUTH';
    case 'resource_exhausted':
      return failure.reason === 'quota' ? QUOTA_EXCEEDED_CODE : 'RATE_LIMIT';
    case 'invalid_argument':
      return failure.reason === 'context_overflow'
        ? CONTEXT_WINDOW_EXCEEDED_CODE
        : 'INVALID_REQUEST';
    case 'not_found':
      return 'UNKNOWN_MODEL';
    case 'unavailable':
    case 'deadline_exceeded':
    case 'internal':
      return 'SERVER';
    case 'unknown':
      return 'UNKNOWN';
    default:
      throw new TypeError(
        `no model failure ${JSON.stringify(failure.code satisfies never)}`,
      );
  }
}

/**
 * The code dsh routes a refusal before the stream by: the gateway's, by its
 * code, `AUTH`, no user's token or a run of a service dsh's user does not
 * serve; `MISSING_CREDENTIAL`, a provider the user has no credential for;
 * `UNKNOWN_MODEL`, a model no provider has; `INVALID_REQUEST`, no such call;
 * `TRANSPORT`, a gateway that cannot take it now; `SERVER`, the gateway's
 * own failure; and an answer that says no code, as of what stands before the
 * gateway, a server's error `TRANSPORT`, the way to the gateway failing, any
 * other `UNKNOWN`.
 */
function codeOfRefusal({
  status,
  code,
}: {
  readonly status: number;
  readonly code?: string;
}): string {
  switch (code) {
    case 'unauthenticated':
    case 'permission_denied':
      return 'AUTH';
    case 'failed_precondition':
      return 'MISSING_CREDENTIAL';
    case 'not_found':
      return 'UNKNOWN_MODEL';
    case 'invalid_argument':
      return 'INVALID_REQUEST';
    case 'unavailable':
      return 'TRANSPORT';
    case undefined:
      return status >= 500 ? 'TRANSPORT' : 'UNKNOWN';
    default:
      return 'SERVER';
  }
}
