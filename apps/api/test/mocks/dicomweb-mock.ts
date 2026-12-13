/** A minimal DICOMweb (QIDO-RS) server for tests and local development. */
import http from 'node:http';

export interface DicomwebMock {
  url: string;
  queries: string[];
  addStudy(accession: string, studyUid: string, series?: number, instances?: number): void;
  failNext(status: number, count?: number): void;
  close(): Promise<void>;
}

export async function startDicomwebMock(opts: { port?: number } = {}): Promise<DicomwebMock> {
  const studies: { accession: string; uid: string; series: number; instances: number }[] = [];
  let fail: { status: number; count: number } | null = null;
  const mock: DicomwebMock = {
    url: '',
    queries: [],
    addStudy(accession, uid, series = 2, instances = 48) {
      studies.push({ accession, uid, series, instances });
    },
    failNext(status, count = 1) {
      fail = { status, count };
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://mock');
    mock.queries.push(url.pathname + url.search);
    if (fail && fail.count > 0) {
      fail.count--;
      res.writeHead(fail.status).end();
      return;
    }
    if (url.pathname !== '/dicom-web/studies' || req.method !== 'GET') {
      res.writeHead(404).end();
      return;
    }
    const acc = url.searchParams.get('AccessionNumber');
    const rows = studies
      .filter((s) => !acc || s.accession === acc)
      .slice(0, Number(url.searchParams.get('limit')) || 100)
      .map((s) => ({
        '0020000D': { vr: 'UI', Value: [s.uid] },
        '00080050': { vr: 'SH', Value: [s.accession] },
        '00080020': { vr: 'DA', Value: ['20261213'] },
        '00080061': { vr: 'CS', Value: ['CR'] },
        '00201206': { vr: 'IS', Value: [s.series] },
        '00201208': { vr: 'IS', Value: [s.instances] },
      }));
    if (!rows.length) {
      res.writeHead(204).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/dicom+json' });
    res.end(JSON.stringify(rows));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
  });
  mock.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return mock;
}
