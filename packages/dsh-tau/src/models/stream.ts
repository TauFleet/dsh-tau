/**
 * A response of the gateway's, as pi-ai's pi-messages client gives its events,
 * as dsh's stream chunks, for the route `fleet` (./adapter.ts): each block's
 * start, deltas and end, a tool call's arguments as their raw JSON; then its
 * usage, and how it ended, with the replay state of one that ended well
 * (./replay.ts). pi-ai ends a response that failed with an event, never by
 * throwing, which is a finish that failed, with its failure's code as dsh names
 * it.
 * @module @sleepymug/dsh-arun/models/stream
 */

import {
  CONTEXT_WINDOW_EXCEEDED_CODE,
  EMPTY_RESPONSE_CODE,
  isContextWindowExceededError,
  isQuotaExceededError,
  LlmError,
  QUOTA_EXCEEDED_CODE,
  ToolCallId,
} from '@deepseek-ai/dsh-llm';
import type {FinishReason, StreamChunk, TokenUsage} from '@deepseek-ai/dsh-llm';
import type {
  AssistantMessage as PiAssistant,
  AssistantMessageEvent,
  Usage,
} from '@earendil-works/pi-ai';
import {isContextOverflow} from '@earendil-works/pi-ai/utils/overflow';
import {type ModelIdentity, replayOf} from './replay.ts';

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
 * @param signal - the caller's: a response that failed once it aborted was
 *     aborted.
 * @throws LlmError `STREAM_CLOSED` for events that end without an end.
 */
export async function* chunksOf(
  events: AsyncIterable<AssistantMessageEvent>,
  model: Answering,
  signal: AbortSignal | undefined,
): AsyncGenerator<StreamChunk> {
  for await (const event of events) {
    switch (event.type) {
      case 'start':
        break;
      case 'text_start':
        yield {
          type: 'block-start',
          index: event.contentIndex,
          blockType: 'text',
        };
        break;
      case 'text_delta':
        yield {
          type: 'text-delta',
          index: event.contentIndex,
          text: event.delta,
        };
        break;
      case 'text_end':
        yield {
          type: 'block-end',
          index: event.contentIndex,
          block: {type: 'text', text: event.content},
        };
        break;
      case 'thinking_start':
        yield {
          type: 'block-start',
          index: event.contentIndex,
          blockType: 'reasoning',
        };
        break;
      case 'thinking_delta':
        yield {
          type: 'reasoning-delta',
          index: event.contentIndex,
          text: event.delta,
        };
        break;
      case 'thinking_end':
        yield {
          type: 'block-end',
          index: event.contentIndex,
          block: {type: 'reasoning', text: event.content},
        };
        break;
      case 'toolcall_start':
        yield {
          type: 'block-start',
          index: event.contentIndex,
          blockType: 'tool-call',
        };
        break;
      case 'toolcall_delta': {
        const call = event.partial.content[event.contentIndex];
        yield {
          type: 'tool-call-delta',
          index: event.contentIndex,
          id: ToolCallId(call?.type === 'toolCall' ? call.id : ''),
          ...(call?.type === 'toolCall' && call.name !== ''
            ? {name: call.name}
            : {}),
          argumentsDelta: event.delta,
        };
        break;
      }
      case 'toolcall_end':
        yield {
          type: 'block-end',
          index: event.contentIndex,
          block: {
            type: 'tool-call',
            id: ToolCallId(event.toolCall.id),
            name: event.toolCall.name,
            arguments: JSON.stringify(event.toolCall.arguments),
          },
        };
        break;
      case 'done': {
        yield {type: 'usage', usage: usageOf(event.message.usage)};
        const reason = finishOf(event.message, model.contextWindow);
        yield {
          type: 'finish',
          reason,
          ...(reason.kind === 'error'
            ? {}
            : {
                replayState: replayOf(
                  event.message,
                  model.model,
                  model.answered,
                ),
              }),
        };
        return;
      }
      case 'error':
        yield {type: 'usage', usage: usageOf(event.error.usage)};
        yield {
          type: 'finish',
          reason: finishOf(
            signal?.aborted === true
              ? {...event.error, stopReason: 'aborted'}
              : event.error,
            model.contextWindow,
          ),
        };
        return;
      default:
        throw new TypeError(
          `no pi-ai event ${JSON.stringify(event satisfies never)}`,
        );
    }
  }
  throw new LlmError(
    'the route fleet: the response ended without its end',
    'STREAM_CLOSED',
  );
}

/**
 * pi-ai's usage, as dsh counts it: its input, which pi-ai counts without what
 * was read from or written to a cache, those, and its output, the reasoning in
 * it.
 */
export function usageOf(usage: Usage): TokenUsage {
  return {
    inputTokens: usage.input,
    outputTokens: usage.output,
    totalTokens: usage.totalTokens,
    ...(usage.cacheRead > 0 ? {cacheReadTokens: usage.cacheRead} : {}),
    ...(usage.cacheWrite > 0 ? {cacheWriteTokens: usage.cacheWrite} : {}),
    ...(usage.reasoning === undefined || usage.reasoning === 0
      ? {}
      : {reasoningTokens: usage.reasoning}),
  };
}

/** How a response ended, as dsh has it. */
function finishOf(message: PiAssistant, contextWindow: number): FinishReason {
  if (
    isContextOverflow(message, contextWindow) ||
    (message.stopReason === 'error' &&
      message.errorMessage !== undefined &&
      isContextWindowExceededError(message.errorMessage))
  ) {
    return {
      kind: 'error',
      failure: {
        message:
          message.errorMessage ??
          `the model ${message.model} was given more than its context window`,
        code: CONTEXT_WINDOW_EXCEEDED_CODE,
      },
    };
  }
  switch (message.stopReason) {
    case 'stop':
      return message.content.length === 0
        ? {
            kind: 'error',
            failure: {
              message: `the model ${message.model} answered nothing`,
              code: EMPTY_RESPONSE_CODE,
            },
          }
        : {kind: 'stop'};
    case 'length':
      return {kind: 'max-tokens'};
    case 'toolUse':
      return {kind: 'tool-calls'};
    case 'aborted':
      return {
        kind: 'aborted',
        failure: {
          message: message.errorMessage ?? 'the call was aborted',
          code: 'ABORTED',
        },
      };
    case 'error': {
      const text = message.errorMessage ?? 'the call failed';
      return {kind: 'error', failure: {message: text, code: codeOf(text)}};
    }
    case 'pending':
    case 'deferred':
      return {
        kind: 'error',
        failure: {
          message: `the model ${message.model} ended ${message.stopReason}`,
          code: 'FLEET_MODELS',
        },
      };
    default:
      throw new TypeError(
        `no stop reason ${JSON.stringify(message.stopReason satisfies never)}`,
      );
  }
}

/**
 * The code of a failure, as dsh routes it, from what it says: the gateway's
 * refusals, its HTTP status and its code's name, and what its provider said.
 */
function codeOf(text: string): string {
  if (/\b(?:401|403)\b|\(unauthenticated\)|\(permission_denied\)/u.test(text)) {
    return 'AUTH';
  }
  if (isQuotaExceededError(text)) return QUOTA_EXCEEDED_CODE;
  if (/\b429\b|rate.?limit/iu.test(text)) return 'RATE_LIMIT';
  if (/\(failed_precondition\)/u.test(text)) return 'MISSING_CREDENTIAL';
  if (/\(not_found\)/u.test(text)) return 'UNKNOWN_MODEL';
  if (/\b(?:400|413)\b|invalid.?request|payload too large/iu.test(text)) {
    return 'INVALID_REQUEST';
  }
  if (/\b5\d\d\b/u.test(text)) return 'SERVER';
  if (/\btime(?:d)?\s*out\b|timeout/iu.test(text)) return 'TIMEOUT';
  if (
    /stream ended without|\b(?:network|connection|socket|fetch)\b|\bECONN[A-Z]+\b|other side closed|\bterminated\b|premature close/iu.test(
      text,
    )
  ) {
    return 'TRANSPORT';
  }
  return 'FLEET_MODELS';
}
