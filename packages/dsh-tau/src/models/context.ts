/**
 * A dsh request as pi-ai's conversation, its `Context`, for the route `fleet`
 * (./adapter.ts): the leading system messages, and a one-shot's `system`, its
 * system prompt; a later system message, and a developer message's text and
 * tool changes, pi-ai's system message in place; a user's text and images, and
 * a tool's result, pi-ai's; an assistant's, as its replay state has it
 * (./replay.ts); and the tools declared now, but those loaded later. An image
 * is sent as dsh's attachment store gives it for the request, after the text
 * dsh names it with, and one dsh offloaded as dsh's text for it.
 * @module @sleepymug/dsh-tau/models/context
 */

import type {AttachmentStore} from '@deepseek-ai/dsh-attachment';
import {
  contentHasImage,
  LlmError,
  offloadedImageText,
  projectOffloadedImages,
  requestImageHandleText,
} from '@deepseek-ai/dsh-llm';
import type {
  ContentBlock,
  GenerateOptions,
  ImageAttachmentAccess,
  ImageBlock,
  Message,
  RequestMessage,
  ToolSchema,
} from '@deepseek-ai/dsh-llm';
import type {
  Context as PiContext,
  ImageContent,
  Message as PiMessage,
  SystemMessage as PiSystem,
  TextContent,
  Tool,
} from '@earendil-works/pi-ai';
import {piAssistantOf} from './replay.ts';

/** An image as dsh sends it, and how it reaches it. */
type ImageRef = ImageBlock['attachment'];

/** How the images of a request are had. */
export interface Images {
  /** dsh's attachment store, which gives each image for the request. */
  readonly store: AttachmentStore;
  /** Where the model's tools read an image, if they can. */
  access(ref: ImageRef): ImageAttachmentAccess | undefined;
  /** What the store gives an image for the request. */
  target(ref: ImageRef): Parameters<AttachmentStore['readImageRequest']>[1];
}

/**
 * The request's conversation, as pi-ai has one.
 * @param images - how the request's images are had; a request with one fails
 *     without.
 * @param degraded - told why an earlier message's replay state is not used.
 */
export async function contextOf(
  options: GenerateOptions,
  images: Images | undefined,
  degraded: (why: string) => void,
): Promise<PiContext> {
  for (const message of options.messages) {
    const changesTools = message.content.some(
      block => block.type === 'tool-addition' || block.type === 'tool-removal',
    );
    if (message.role !== 'developer' && changesTools) {
      throw unsupported(`a ${message.role} message that changes tools`);
    }
    if (
      message.role !== 'user' &&
      message.role !== 'tool' &&
      contentHasImage(message.content)
    ) {
      throw unsupported(`an image in a ${message.role} message`);
    }
  }
  const prompt = [options.system ?? ''];
  let lead = 0;
  for (const message of options.messages) {
    if (message.role !== 'system') break;
    prompt.push(systemTextOf(message.content));
    lead++;
  }
  let history: readonly RequestMessage[] = options.messages.slice(lead);
  const hasImages = history.some(message => contentHasImage(message.content));
  if (hasImages && images === undefined) {
    throw unsupported('an image, without dsh’s attachment store');
  }
  const versions =
    images === undefined
      ? new Map<string, RequestImage>()
      : await requestImages(history, images, options.signal);
  if (images !== undefined) {
    history = projectOffloadedImages(history, ref =>
      offloadedImageText(ref, images.access(ref)),
    );
  }
  const parts = (content: readonly ContentBlock[]) =>
    partsOf(content, versions, images);
  const toolNames = new Map<string, string>();
  const messages: PiMessage[] = [];
  for (const message of history) {
    switch (message.role) {
      case 'system': {
        const text = systemTextOf(message.content);
        if (text !== '') {
          messages.push({role: 'system', content: text, timestamp: 0});
        }
        break;
      }
      case 'developer': {
        const change = developerOf(message.content, options.tools ?? []);
        if (change !== undefined) messages.push(change);
        break;
      }
      case 'assistant': {
        const assistant = piAssistantOf(message, degraded);
        for (const block of assistant.content) {
          if (block.type === 'toolCall') toolNames.set(block.id, block.name);
        }
        messages.push(assistant);
        break;
      }
      case 'tool': {
        const content = parts(message.content);
        messages.push({
          role: 'toolResult',
          toolCallId: message.toolCallId,
          toolName: toolNames.get(message.toolCallId) ?? 'unknown',
          content:
            typeof content === 'string'
              ? [{type: 'text', text: content === '' ? '(no output)' : content}]
              : content,
          isError: message.isError ?? false,
          timestamp: 0,
        });
        break;
      }
      case 'user':
        messages.push({
          role: 'user',
          content: parts(message.content),
          timestamp: 0,
        });
        break;
      default:
        throw new TypeError(
          `no message role ${JSON.stringify(message satisfies never)}`,
        );
    }
  }
  const systemPrompt = prompt.filter(text => text !== '').join('\n\n');
  const tools = (options.tools ?? [])
    .filter(tool => tool.deferLoading !== true)
    .map(toolOf);
  return {
    ...(systemPrompt === '' ? {} : {systemPrompt}),
    messages,
    ...(tools.length === 0 ? {} : {tools}),
  };
}

/** An image, as dsh's attachment store gives it for a request. */
type RequestImage = Awaited<ReturnType<AttachmentStore['readImageRequest']>>;

/** Each image the request sends, but those offloaded, by its attachment. */
async function requestImages(
  messages: readonly RequestMessage[],
  images: Images,
  signal: AbortSignal | undefined,
): Promise<Map<string, RequestImage>> {
  const refs = new Map<string, ImageRef>();
  for (const message of messages) {
    for (const block of message.content) {
      if (block.type === 'image' && block.offloaded !== true) {
        refs.set(block.attachment.attachmentId, block.attachment);
      }
    }
  }
  const versions = await Promise.all(
    [...refs.values()].map(ref =>
      images.store.readImageRequest(ref, images.target(ref), signal),
    ),
  );
  return new Map(
    [...refs.keys()].map((id, index) => [id, versions[index] as RequestImage]),
  );
}

/**
 * A user's or a tool's content, as pi-ai has it: its text, or, with an image,
 * its parts, each image after the text dsh names it with.
 */
function partsOf(
  content: readonly ContentBlock[],
  versions: ReadonlyMap<string, RequestImage>,
  images: Images | undefined,
): string | Array<TextContent | ImageContent> {
  const parts: Array<TextContent | ImageContent> = [];
  for (const block of content) {
    switch (block.type) {
      case 'text':
        if (block.text !== '') parts.push({type: 'text', text: block.text});
        break;
      case 'image': {
        const version = versions.get(block.attachment.attachmentId);
        if (version === undefined) break;
        parts.push({
          type: 'text',
          text: requestImageHandleText(
            block.attachment,
            version,
            images?.access(block.attachment),
          ),
        });
        parts.push({
          type: 'image',
          data: Buffer.from(version.data).toString('base64'),
          mimeType: version.mediaType,
        });
        break;
      }
      default:
        break;
    }
  }
  return parts.every(part => part.type === 'text')
    ? parts.map(part => part.text).join('')
    : parts;
}

/**
 * A developer message as pi-ai's system message in place: its text, and the
 * tools it adds, as the request declares them, and removes; none for one that
 * says nothing.
 */
function developerOf(
  content: readonly ContentBlock[],
  tools: readonly ToolSchema[],
): PiSystem | undefined {
  const text: TextContent[] = [];
  const toolsAdded: Tool[] = [];
  const toolsRemoved: Array<{name: string}> = [];
  for (const block of content) {
    switch (block.type) {
      case 'text':
        if (block.text !== '') text.push({type: 'text', text: block.text});
        break;
      case 'tool-addition': {
        const tool = tools.find(({name}) => name === block.toolName);
        if (tool === undefined) {
          throw new LlmError(
            `the route fleet: a tool added is not declared, ${block.toolName}`,
            'INVALID_REQUEST',
          );
        }
        toolsAdded.push(toolOf(tool));
        break;
      }
      case 'tool-removal':
        toolsRemoved.push({name: block.toolName});
        break;
      default:
        throw unsupported(`a developer message's ${block.type}`);
    }
  }
  if (text.length + toolsAdded.length + toolsRemoved.length === 0) {
    return undefined;
  }
  return {
    role: 'system',
    content: text,
    timestamp: 0,
    ...(toolsAdded.length === 0 ? {} : {toolsAdded}),
    ...(toolsRemoved.length === 0 ? {} : {toolsRemoved}),
  };
}

/** A tool as pi-ai declares it. */
function toolOf({name, description, parameters}: ToolSchema): Tool {
  return {name, description, parameters};
}

/**
 * The text of a system message, whose blocks are its sections, each one's
 * text, which dsh leaves the adapter to part.
 */
function systemTextOf(content: Message['content']): string {
  return content
    .flatMap(block => (block.type === 'text' ? block.text.trim() : []))
    .filter(text => text !== '')
    .join('\n\n');
}

function unsupported(what: string): LlmError {
  return new LlmError(
    `the route fleet cannot send ${what}`,
    'UNSUPPORTED_CONTENT',
  );
}
