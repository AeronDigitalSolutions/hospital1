/**
 * Phase 10: low-bandwidth (2G) support on the API — response compression and ETag/304.
 */
import { describe, expect, it } from 'vitest';
import express from 'express';
import http from 'node:http';
import zlib from 'node:zlib';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { compressionMiddleware, pickEncoding } from '../src/middleware/compression.js';

/** Raw GET that does not decompress, so the bytes on the wire can be checked. */
function rawGet(server: http.Server, path: string, headers: Record<string, string>) {
  const { port } = server.address() as { port: number };
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path, headers }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      })
      .on('error', reject);
  });
}

function testApp() {
  const app = express();
  app.set('etag', 'strong');
  app.use(compressionMiddleware());
  const big = { success: true, data: Array.from({ length: 200 }, (_, i) => ({ id: `appt-${i}`, doctor: 'Dr. Sharma', department: 'General Medicine', status: 'BOOKED' })) };
  app.get('/big', (_req, res) => res.json(big));
  app.get('/small', (_req, res) => res.json({ success: true, data: { ok: 1 } }));
  app.get('/stream', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain');
    res.write('x'.repeat(5000));
    res.end();
  });
  app.get('/png', (_req, res) => res.type('png').send(Buffer.alloc(5000, 1)));
  return { app, big };
}

describe('Phase 10: low bandwidth', () => {
  it('picks brotli, then gzip, honouring q=0', () => {
    expect(pickEncoding('gzip, deflate, br')).toBe('br');
    expect(pickEncoding('gzip')).toBe('gzip');
    expect(pickEncoding('br;q=0, gzip')).toBe('gzip');
    expect(pickEncoding('identity')).toBeNull();
    expect(pickEncoding(undefined)).toBeNull();
    expect(pickEncoding('*')).toBe('br');
  });

  it('compresses large JSON with brotli or gzip and it decodes to the same body', async () => {
    const { app, big } = testApp();
    const server = app.listen(0);
    try {
      const plain = Buffer.from(JSON.stringify(big));
      const br = await rawGet(server, '/big', { 'Accept-Encoding': 'br, gzip' });
      expect(br.headers['content-encoding']).toBe('br');
      expect(br.headers.vary).toMatch(/Accept-Encoding/);
      expect(Number(br.headers['content-length'])).toBe(br.body.length);
      expect(br.body.length).toBeLessThan(plain.length / 5);
      expect(JSON.parse(zlib.brotliDecompressSync(br.body).toString())).toEqual(big);

      const gz = await rawGet(server, '/big', { 'Accept-Encoding': 'gzip' });
      expect(gz.headers['content-encoding']).toBe('gzip');
      expect(JSON.parse(zlib.gunzipSync(gz.body).toString())).toEqual(big);

      const none = await rawGet(server, '/big', {});
      expect(none.headers['content-encoding']).toBeUndefined();
      expect(none.body.length).toBe(plain.length);
    } finally {
      server.close();
    }
  });

  it('leaves small, streamed and binary responses alone', async () => {
    const { app } = testApp();
    const server = app.listen(0);
    try {
      for (const path of ['/small', '/stream', '/png']) {
        const r = await rawGet(server, path, { 'Accept-Encoding': 'br, gzip' });
        expect(r.status).toBe(200);
        expect(r.headers['content-encoding'], path).toBeUndefined();
      }
      expect((await rawGet(server, '/stream', { 'Accept-Encoding': 'gzip' })).body.length).toBe(5000);
    } finally {
      server.close();
    }
  });

  it('answers 304 with no body when the ETag still matches, compressed or not', async () => {
    const { app } = testApp();
    const server = app.listen(0);
    try {
      const first = await rawGet(server, '/big', { 'Accept-Encoding': 'br' });
      const etag = String(first.headers.etag);
      expect(etag).toMatch(/^"/);
      const again = await rawGet(server, '/big', { 'Accept-Encoding': 'br', 'If-None-Match': etag });
      expect(again.status).toBe(304);
      expect(again.body.length).toBe(0);
      // The ETag is of the content, not the encoding.
      expect((await rawGet(server, '/big', { 'If-None-Match': etag })).status).toBe(304);
    } finally {
      server.close();
    }
  });

  it('the real API sends ETags, 304s and lets the app read the ETag over CORS', async () => {
    const app = createApp();
    const first = await request(app).get('/').set('Accept-Encoding', 'gzip');
    expect(first.status).toBe(200);
    const etag = first.headers.etag;
    expect(etag).toBeTruthy();
    const again = await request(app).get('/').set('If-None-Match', etag!);
    expect(again.status).toBe(304);
    const pre = await request(app).options('/api/v1/me/profile').set('Origin', 'http://localhost:3000').set('Access-Control-Request-Method', 'GET').set('Access-Control-Request-Headers', 'if-none-match');
    expect(String(pre.headers['access-control-allow-headers'])).toMatch(/If-None-Match/i);
  });
});
