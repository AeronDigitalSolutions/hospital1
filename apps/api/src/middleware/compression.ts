import { Request, Response, NextFunction } from 'express';
import zlib from 'node:zlib';

/**
 * Compresses JSON and text responses for slow networks (2G/3G patients). Uses Node's zlib, so no
 * extra dependency: brotli when the client accepts it, otherwise gzip.
 *
 * Only whole responses sent with res.send/res.json (one res.end call with the body) are
 * compressed; streamed responses (files, PDFs, record pushes) pass through untouched. ETags are
 * computed by Express on the uncompressed body before this runs, so 304 answers still work.
 */
const MIN_BYTES = 1024;
const MAX_BYTES = 8 * 1024 * 1024;
const COMPRESSIBLE = /^(application\/(json|.*\+json|javascript|xml|.*\+xml)|text\/)/i;

export function pickEncoding(acceptEncoding: string | undefined): 'br' | 'gzip' | null {
  const accepted = new Map<string, number>();
  for (const part of String(acceptEncoding ?? '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';');
    if (!name) continue;
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    accepted.set(name, q ? Number(q.slice(2)) || 0 : 1);
  }
  const ok = (n: string) => (accepted.get(n) ?? accepted.get('*') ?? 0) > 0;
  if (ok('br')) return 'br';
  if (ok('gzip')) return 'gzip';
  return null;
}

export function compressionMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'HEAD') return next();
    const encoding = pickEncoding(req.header('accept-encoding'));
    res.vary('Accept-Encoding');
    if (!encoding) return next();

    let streamed = false;
    const write = res.write.bind(res);
    res.write = ((...args: Parameters<Response['write']>) => {
      streamed = true;
      return write(...args);
    }) as Response['write'];

    const end = res.end.bind(res);
    res.end = ((chunk?: unknown, encodingOrCb?: unknown, cb?: unknown) => {
      const body = typeof chunk === 'string' ? Buffer.from(chunk, typeof encodingOrCb === 'string' ? (encodingOrCb as BufferEncoding) : 'utf8') : Buffer.isBuffer(chunk) ? chunk : null;
      const type = String(res.getHeader('Content-Type') ?? '');
      if (
        streamed ||
        !body ||
        res.headersSent ||
        body.length < MIN_BYTES ||
        body.length > MAX_BYTES ||
        res.statusCode === 204 ||
        res.statusCode === 304 ||
        res.getHeader('Content-Encoding') ||
        !COMPRESSIBLE.test(type)
      ) {
        return end(chunk as never, encodingOrCb as never, cb as never);
      }
      const out =
        encoding === 'br'
          ? zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length } })
          : zlib.gzipSync(body, { level: 6 });
      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Content-Length', out.length);
      const done = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
      return end(out, done as never);
    }) as Response['end'];
    next();
  };
}
