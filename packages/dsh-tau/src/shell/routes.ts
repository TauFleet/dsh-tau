/**
 * The shells' routes on dsh's web connection, below `/api/tau/shell/`, which
 * the web UI's box terminal calls (docs/dsh-tau/shell/index.md). dsh's
 * connection lets only the owner reach them, as it does dsh's own terminal,
 * and answers anyone else 403.
 *
 * - `POST open`, `{sessionId, tab, cols, rows}`: `{id}`, of a shell the
 *   web UI's tab `tab` opened; 404 for a session that is not a tau's.
 * - `GET output?id=`: what the shell writes, then how it ended, one JSON
 *   frame a line, `{output}`, base64, then `{exit}`, while the request
 *   lasts.
 * - `POST input`, `{id, data}`: `{}`.
 * - `POST resize`, `{id, cols, rows}`: `{}`.
 * - `POST close`, `{id}`: `{}`, once the shell ended.
 * - `GET list?sessionId=`: `{shells}`, the session's open shells, each
 *   `{id, tab}`.
 *
 * A shell that is not open is 404, and a malformed request 400.
 * @module @sleepymug/dsh-tau/shell/routes
 */

import type {ConnectionFetchRoute} from '@deepseek-ai/dsh-client-connection';
import {z} from 'zod';
import type {Shells} from './shells.ts';

/** The routes' common path. */
export const SHELL_PATH = '/api/tau/shell';

const Size = {
  cols: z.number().int().min(1),
  rows: z.number().int().min(1),
};
const Open = z.object({
  sessionId: z.string().min(1),
  tab: z.string().min(1),
  ...Size,
});
const Input = z.object({id: z.string().min(1), data: z.string()});
const Resize = z.object({id: z.string().min(1), ...Size});
const Close = z.object({id: z.string().min(1)});

/** The shells' routes. */
export function shellRoutes(shells: Shells): ConnectionFetchRoute[] {
  return [
    post('open', Open, async ({sessionId, tab, cols, rows}) => {
      const id = await shells.open(sessionId, tab, {cols, rows});
      return id === undefined
        ? failure(404, `${sessionId} is not a tau's session`)
        : Response.json({id});
    }),
    {
      path: `${SHELL_PATH}/output`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async request => {
        const id = new URL(request.url).searchParams.get('id') ?? '';
        const frames = shells.follow(id, request.signal);
        if (frames === undefined) return notOpen(id);
        return new Response(ndjson(frames), {
          headers: {
            'content-type': 'application/x-ndjson',
            'cache-control': 'no-store',
          },
        });
      },
    },
    post('input', Input, async ({id, data}) =>
      shells.input(id, data) ? Response.json({}) : notOpen(id),
    ),
    post('resize', Resize, async ({id, cols, rows}) =>
      shells.resize(id, cols, rows) ? Response.json({}) : notOpen(id),
    ),
    post('close', Close, async ({id}) =>
      (await shells.close(id)) ? Response.json({}) : notOpen(id),
    ),
    {
      path: `${SHELL_PATH}/list`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async request => {
        const sessionId =
          new URL(request.url).searchParams.get('sessionId') ?? '';
        return Response.json({shells: shells.list(sessionId)});
      },
    },
  ];
}

/** A POST route whose JSON body `schema` checks before `handle` sees it. */
function post<T>(
  name: string,
  schema: z.ZodType<T>,
  handle: (body: T) => Promise<Response>,
): ConnectionFetchRoute {
  return {
    path: `${SHELL_PATH}/${name}`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async request => {
      const body = schema.safeParse(
        await request.json().catch(() => undefined),
      );
      return body.success
        ? await handle(body.data)
        : failure(400, z.prettifyError(body.error));
    },
  };
}

/** Each frame as a line of JSON. */
function ndjson(frames: AsyncIterable<unknown>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator = frames[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      const next = await iterator.next();
      if (next.done === true) {
        controller.close();
      } else {
        controller.enqueue(encoder.encode(`${JSON.stringify(next.value)}\n`));
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

function notOpen(id: string): Response {
  return failure(404, `no shell ${id} is open`);
}

function failure(status: number, message: string): Response {
  return Response.json({error: message}, {status});
}
