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
  AssistantMessage,
  ContentBlock,
  GenerateOptions,
  ImageAttachmentAccess,
  ImageBlock,
  Message,
  RequestMessage,
  ToolResultMessage,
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
    refuseUnsupported(message);
  }
  const later = options.messages.findIndex(({role}) => role !== 'system');
  const lead = later === -1 ? options.messages.length : later;
  let history: readonly RequestMessage[] = options.messages.slice(lead);
  let versions = new Map<string, RequestImage>();
  if (images !== undefined) {
    versions = await requestImages(history, images, options.signal);
    history = projectOffloadedImages(history, ref =>
      offloadedImageText(ref, images.access(ref)),
    );
  } else if (history.some(message => contentHasImage(message.content))) {
    throw unsupported('an image, without dsh’s attachment store');
  }
  const declared = options.tools ?? [];
  const conversion = new Conversion(declared, versions, images, degraded);
  const messages = history
    .map(message => conversion.piMessageOf(message))
    .filter(message => message !== undefined);
  const context: PiContext = {messages};
  const systemPrompt = promptOf(
    options.system,
    options.messages.slice(0, lead),
  );
  if (systemPrompt !== '') context.systemPrompt = systemPrompt;
  const tools = declared.filter(tool => tool.deferLoading !== true).map(toolOf);
  if (tools.length > 0) context.tools = tools;
  return context;
}

/** Whether a message adds or removes tools. */
export function changesTools({content}: RequestMessage): boolean {
  return content.some(
    ({type}) => type === 'tool-addition' || type === 'tool-removal',
  );
}

/** Fail on a message with what its role cannot have in pi-ai's. */
function refuseUnsupported(message: RequestMessage): void {
  const {role, content} = message;
  if (role !== 'developer' && changesTools(message)) {
    throw unsupported(`a ${role} message that changes tools`);
  }
  if (role !== 'user' && role !== 'tool' && contentHasImage(content)) {
    throw unsupported(`an image in a ${role} message`);
  }
}

/** The system prompt: a one-shot's, then the leading system messages'. */
function promptOf(
  system: string | undefined,
  lead: readonly RequestMessage[],
): string {
  const texts = lead.map(({content}) => systemTextOf(content));
  return [system ?? '', ...texts].filter(text => text !== '').join('\n\n');
}

/**
 * A request's messages after its system prompt, as pi-ai's, converted in their
 * order: a tool's result has the tool's name, which its call before it says.
 */
class Conversion {
  /** The tools the messages converted so far call, by the call's id. */
  private readonly toolNames = new Map<string, string>();

  constructor(
    private readonly tools: readonly ToolSchema[],
    private readonly versions: ReadonlyMap<string, RequestImage>,
    private readonly images: Images | undefined,
    private readonly degraded: (why: string) => void,
  ) {}

  /** The next message, as pi-ai's; none for one that says nothing. */
  piMessageOf(message: RequestMessage): PiMessage | undefined {
    switch (message.role) {
      case 'system': {
        const text = systemTextOf(message.content);
        if (text === '') return undefined;
        return {role: 'system', content: text, timestamp: 0};
      }
      case 'developer':
        return developerOf(message.content, this.tools);
      case 'assistant':
        return this.assistantOf(message);
      case 'tool':
        return this.toolResultOf(message);
      case 'user':
        return {
          role: 'user',
          content: partsOf(message.content, this.versions, this.images),
          timestamp: 0,
        };
      default:
        throw new TypeError(
          `no message role ${JSON.stringify(message satisfies never)}`,
        );
    }
  }

  private assistantOf(message: AssistantMessage): PiMessage {
    const assistant = piAssistantOf(message, this.degraded);
    for (const block of assistant.content) {
      if (block.type === 'toolCall') this.toolNames.set(block.id, block.name);
    }
    return assistant;
  }

  private toolResultOf(message: ToolResultMessage): PiMessage {
    let content = partsOf(message.content, this.versions, this.images);
    if (typeof content === 'string') {
      const text = content === '' ? '(no output)' : content;
      content = [{type: 'text', text}];
    }
    return {
      role: 'toolResult',
      toolCallId: message.toolCallId,
      toolName: this.toolNames.get(message.toolCallId) ?? 'unknown',
      content,
      isError: message.isError ?? false,
      timestamp: 0,
    };
  }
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
  const change: PiSystem = {role: 'system', content: text, timestamp: 0};
  if (toolsAdded.length > 0) change.toolsAdded = toolsAdded;
  if (toolsRemoved.length > 0) change.toolsRemoved = toolsRemoved;
  return change;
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
