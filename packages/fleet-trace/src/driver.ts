/**
 * fleet-trace's driver, a dsh plugin that the scratch profile mounts
 * (./run.ts): on its socket, it makes a session as the web UI does, in a
 * folder's dsh workspace, with the profile's default agent preset, gives it
 * a prompt, waits until its agent is done with it, and answers with why its
 * last turn ended and the last text its agent wrote. One request, one line
 * of JSON, each way. The services' types are written out here as far as
 * they are used, so this module imports nothing of dsh's.
 * @module @sleepymug/fleet-trace/driver
 */

import {randomUUID} from 'node:crypto';
import {rmSync} from 'node:fs';
import {createServer, type Socket} from 'node:net';
import {messageOf} from './error.ts';

/** An event of a session's log. */
interface SessionEvent {
  seq: number;
  type: string;
  data?: unknown;
}

/** Asks for a page of a session's log: its last, or the one before a seq. */
interface EventsRequest {
  address: {kind: 'session'; sessionId: string};
  /** The end of the log to read back from, as the first page's cursor says. */
  throughSeq?: number;
  beforeSeq?: number;
}

/** A page of a session's log, and whether there are events before it. */
interface EventsPage {
  records: ReadonlyArray<{event: SessionEvent}>;
  hasMore: boolean;
  cursor: number;
}

/** What the driver asks of dsh. */
export interface Services {
  workspaceRegistry: {create(path: string): Promise<{id: string}>};
  sessionController: {
    create(request: {sessionId: string; workspaceId: string}): Promise<unknown>;
    prompt(
      request: {
        requestId: string;
        sessionId: string;
        mode: 'queue';
        content: Array<{type: 'text'; text: string}>;
      },
      signal: AbortSignal,
    ): Promise<unknown>;
    events(request: EventsRequest, signal: AbortSignal): Promise<EventsPage>;
  };
  agents: {get(sessionId: string): {whenIdle(): Promise<unknown>} | undefined};
}

/** A request: a session in `project`'s workspace, given `prompt`. */
export interface Request {
  project: string;
  prompt: string;
}

/**
 * How a session's last turn went: the session, why the turn ended, as dsh logs
 * it, and the last text its agent wrote.
 */
export interface Settled {
  sessionId: string;
  end: unknown;
  text: string;
}

/** What an `assistant/message` event of a session carries, as far as read. */
interface AssistantMessage {
  message?: {content?: ReadonlyArray<{type: string; text?: string}>};
}

export const name = 'fleet-trace-driver';
export const inject: string[] = [
  'workspaceRegistry',
  'sessionController',
  'agents',
];

export interface Config {
  /** Where it listens. */
  socket: string;
}

export async function apply(
  ctx: Services & {effect(execute: () => () => void, label?: string): void},
  config: Config,
): Promise<void> {
  rmSync(config.socket, {force: true});
  const server = createServer(socket => {
    serve(ctx, socket);
  });
  await new Promise<void>(resolve => {
    server.listen(config.socket, resolve);
  });
  ctx.effect(
    () => () => {
      server.close();
    },
    'fleet-trace driver',
  );
}

/** Make a session, prompt it, and wait until its agent is done. */
export async function settle(
  services: Services,
  {project, prompt}: Request,
): Promise<Settled> {
  const signal = new AbortController().signal;
  const workspace = await services.workspaceRegistry.create(project);
  const sessionId = `session-${randomUUID()}`;
  await services.sessionController.create({
    sessionId,
    workspaceId: workspace.id,
  });
  await services.sessionController.prompt(
    {
      requestId: randomUUID(),
      sessionId,
      mode: 'queue',
      content: [{type: 'text', text: prompt}],
    },
    signal,
  );
  // An accepted prompt has woken the agent already, so idle means it is done
  // with it.
  await services.agents.get(sessionId)?.whenIdle();
  const events = await logOf(services, sessionId, signal);
  return {sessionId, ...lastTurnOf(events)};
}

/** A session's whole log, read back from its end, page by page. */
async function logOf(
  {sessionController}: Services,
  sessionId: string,
  signal: AbortSignal,
): Promise<SessionEvent[]> {
  const address = {kind: 'session', sessionId} as const;
  let page = await sessionController.events({address}, signal);
  const throughSeq = page.cursor;
  const pages = [page.records];
  while (page.hasMore && page.records.length > 0) {
    const beforeSeq = page.records[0]?.event.seq;
    page = await sessionController.events(
      {address, throughSeq, beforeSeq},
      signal,
    );
    pages.unshift(page.records);
  }
  return pages.flat().map(({event}) => event);
}

/** Why a session's last turn ended, and the last text its agent wrote. */
function lastTurnOf(
  events: readonly SessionEvent[],
): Pick<Settled, 'end' | 'text'> {
  let end: unknown;
  let text = '';
  for (const {type, data} of events) {
    if (type === 'turn/end') {
      end = (data as {reason?: unknown} | undefined)?.reason;
    }
    if (type === 'assistant/message') {
      const written = textOf(data as AssistantMessage | undefined);
      if (written !== '') text = written;
    }
  }
  return {end, text};
}

function textOf(data: AssistantMessage | undefined): string {
  const content = data?.message?.content ?? [];
  return content
    .map(block => (block.type === 'text' ? (block.text ?? '') : ''))
    .join('');
}

function serve(services: Services, socket: Socket): void {
  let line = '';
  socket.setEncoding('utf8');
  socket.on('error', () => {});
  socket.on('data', (chunk: string) => {
    line += chunk;
    if (!line.includes('\n')) return;
    socket.removeAllListeners('data');
    let request: Request;
    try {
      request = JSON.parse(line) as Request;
    } catch {
      socket.end(`${JSON.stringify({error: 'the request is not JSON'})}\n`);
      return;
    }
    settle(services, request).then(
      settled => {
        socket.end(`${JSON.stringify({ok: settled})}\n`);
      },
      (error: unknown) => {
        socket.end(`${JSON.stringify({error: messageOf(error)})}\n`);
      },
    );
  });
}
