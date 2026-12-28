import type { Env } from './env';

export class HttpError extends Error {
  constructor(public status: number, public code: string, public extra: Record<string, unknown> = {}) {
    super(code);
  }
}

export interface Ctx {
  req: Request;
  env: Env;
  url: URL;
  now: number;
  params: string[];
}

export type Route = [method: string, pattern: RegExp, handler: (c: Ctx) => Promise<unknown>];

export class Reply {
  constructor(public body: unknown, public headers: Record<string, string> = {}) {}
}

export async function readBody(c: Ctx): Promise<Record<string, unknown>> {
  if (Number(c.req.headers.get('Content-Length') ?? 0) > 100_000) throw new HttpError(413, 'too_large');
  const body = await c.req.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'body');
  return body as Record<string, unknown>;
}

const respond = (body: unknown, status: number, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });

export async function handle(req: Request, env: Env, routes: Route[], now: number): Promise<Response> {
  const url = new URL(req.url);
  try {
    // أي تعديل يجب أن يأتي من صفحات التطبيق نفسه
    if (req.method !== 'GET' && req.headers.get('Origin') !== url.origin) throw new HttpError(403, 'origin');
    for (const [method, pattern, handler] of routes) {
      const m = method === req.method && pattern.exec(url.pathname);
      if (!m) continue;
      const out = await handler({ req, env, url, now, params: m.slice(1) });
      return out instanceof Reply ? respond(out.body, 200, out.headers) : respond(out, 200);
    }
    throw new HttpError(404, 'not_found');
  } catch (e) {
    if (e instanceof HttpError) return respond({ error: e.code, ...e.extra }, e.status);
    console.error(e instanceof Error ? e.message : e);
    return respond({ error: 'internal' }, 500);
  }
}
