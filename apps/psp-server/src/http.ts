import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { PspCommand, PspErrorResponse } from '@remiel/contracts/psp';
import { ApiError } from './errors.ts';
import type { PspService } from './service.ts';
import { command, pingBatch, registration, uuid } from './validation.ts';

const MAX_BODY_BYTES = 1024 * 1024;

const tripCommands = {
  extend: 'extend', arrived: 'arrived', safe: 'safe', cancel: 'cancel',
  'manual-sos': 'manual_sos', 'need-help': 'need_help',
  // PREDICT's wire encoder uses the ACK names as paths.
  manual_sos: 'manual_sos', need_help: 'need_help',
} as const satisfies Record<string, PspCommand>;

const dispatcherFiles = {
  '/dispatcher': ['dispatcher.html', 'text/html; charset=utf-8'],
  '/dispatcher/': ['dispatcher.html', 'text/html; charset=utf-8'],
  '/dispatcher/dispatcher.js': ['dispatcher.js', 'text/javascript; charset=utf-8'],
  '/dispatcher/dispatcher.css': ['dispatcher.css', 'text/css; charset=utf-8'],
} as const;

function send(response: ServerResponse, status: number, contentType: string, data: string | Buffer): void {
  response.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  });
  response.end(data);
}

function json(response: ServerResponse, status: number, value: unknown): void {
  send(response, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function bearer(request: IncomingMessage): string {
  const match = /^Bearer ([A-Za-z0-9_-]{32,128})$/i.exec(request.headers.authorization ?? '');
  if (!match?.[1]) throw new ApiError(401, 'unauthorized', 'Bearer token required');
  return match[1];
}

async function body(request: IncomingMessage): Promise<unknown> {
  if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'unsupported_media_type', 'Use application/json');
  }
  if (Number(request.headers['content-length']) > MAX_BODY_BYTES) {
    throw new ApiError(413, 'payload_too_large', 'Request exceeds 1 MiB');
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_BODY_BYTES) throw new ApiError(413, 'payload_too_large', 'Request exceeds 1 MiB');
    chunks.push(buffer);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes))) as unknown;
  } catch {
    throw new ApiError(400, 'invalid_request', 'Invalid UTF-8 JSON');
  }
}

export function createPspServer(service: PspService, watchdogIntervalMs: number, logError = console.error): Server {
  service.watchdog(true);
  let watchdogFailed = false;
  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (req.method === 'GET') {
        if (path === '/health') {
          if (watchdogFailed) throw new ApiError(503, 'service_unavailable', 'Watchdog unavailable');
          return json(res, 200, { ok: true, simulator_only: true });
        }
        if (path === '/policy') return json(res, 200, service.policy());
        if (path === '/dispatcher/feed') return json(res, 200, service.feed(bearer(req)));
        if (Object.hasOwn(dispatcherFiles, path)) {
          const [name, type] = dispatcherFiles[path as keyof typeof dispatcherFiles];
          return send(res, 200, type, readFileSync(new URL(`../public/${name}`, import.meta.url)));
        }
        const trip = /^\/trips\/([^/]+)$/.exec(path);
        if (trip) return json(res, 200, service.status(uuid(trip[1], 'trip_id'), bearer(req)));
        const zone = /^\/dispatcher\/trips\/([^/]+)\/zone$/.exec(path);
        if (zone) return json(res, 200, service.zoneMap(uuid(zone[1], 'trip_id'), bearer(req)));
      }
      if (req.method === 'POST') {
        if (path === '/trips') {
          const { ack, replay } = service.register(registration(await body(req)));
          return json(res, replay ? 200 : 201, ack);
        }
        const trip = /^\/trips\/([^/]+)\/([^/]+)$/.exec(path);
        if (trip?.[2]) {
          const tripId = uuid(trip[1], 'trip_id');
          if (trip[2] === 'pings') {
            const token = bearer(req);
            return json(res, 200, service.pings(pingBatch(await body(req), tripId), token));
          }
          if (Object.hasOwn(tripCommands, trip[2])) {
            const token = bearer(req);
            const action = tripCommands[trip[2] as keyof typeof tripCommands];
            return json(res, 200, service.command(tripId, token, action, command(action, await body(req))));
          }
        }
        const operator = /^\/dispatcher\/trips\/([^/]+)\/(ack|close)$/.exec(path);
        if (operator) {
          const tripId = uuid(operator[1], 'trip_id');
          const token = bearer(req);
          const action = operator[2] === 'ack' ? 'operator_ack' : 'operator_close';
          return json(res, 200, service.command(tripId, token, action, command(action, await body(req))));
        }
      }
      throw new ApiError(404, 'not_found', 'Endpoint not found');
    } catch (error) {
      req.resume();
      if (res.destroyed) return;
      if (error instanceof ApiError) {
        if (error.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
        if (error.detail.retry_after_s) res.setHeader('Retry-After', error.detail.retry_after_s);
        return json(res, error.status, { error: error.detail } satisfies PspErrorResponse);
      }
      logError('PSP request failed', error instanceof Error ? error.name : 'unknown');
      return json(res, 500, { error: { code: 'internal_error', message: 'Request could not be processed' } } satisfies PspErrorResponse);
    }
  });
  const timer = setInterval(() => {
    try {
      service.watchdog();
      watchdogFailed = false;
    } catch (error) {
      if (!watchdogFailed) logError('PSP watchdog failed', error instanceof Error ? error.name : 'unknown');
      watchdogFailed = true;
    }
  }, watchdogIntervalMs);
  timer.unref();
  server.on('close', () => clearInterval(timer));
  return server;
}
