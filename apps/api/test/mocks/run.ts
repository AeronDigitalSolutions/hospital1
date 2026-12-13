/**
 * Runs the mock ABDM gateway (port 4610) and mock DICOMweb PACS (port 4611) for local
 * development and end-to-end checks. Never point a production server at these.
 *
 *   npx tsx test/mocks/run.ts [bridgeUrl]
 *
 * Then start the API with ABDM_MODE=sandbox ABDM_GATEWAY_URL=http://127.0.0.1:4610/gateway
 * ABDM_ABHA_URL=http://127.0.0.1:4610/abha ABDM_FACILITY_URL=http://127.0.0.1:4610/hfr ABDM_CLIENT_ID=test-client
 * ABDM_CLIENT_SECRET=test-secret-do-not-use ABDM_HIP_ID=UPUMS-TEST-HIP PACS_MODE=dicomweb
 * PACS_DICOMWEB_URL=http://127.0.0.1:4611/dicom-web.
 *
 * Control endpoint (port 4612): POST /share {"abhaNumber":"91-4444-5555-6666"} simulates a
 * Scan & Share; POST /grant {"consentRequestId":"..."} grants an HIU consent request;
 * POST /study {"accession":"ACC...","uid":"1.2.3"} puts a study in the PACS.
 */
import http from 'node:http';
import { MOCK_ACCOUNTS, startAbdmMock } from './abdm-mock.js';
import { startDicomwebMock } from './dicomweb-mock.js';

const bridge = process.argv[2] ?? 'http://127.0.0.1:4000/api/v1/abdm';
const abdm = await startAbdmMock({ port: 4610, bridgeUrl: bridge });
const pacs = await startDicomwebMock({ port: 4611 });
console.log(`[mock] ABDM gateway ${abdm.url} (callbacks to ${bridge}); DICOMweb ${pacs.url}/dicom-web`);

http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      try {
        const body = raw ? JSON.parse(raw) : {};
        if (req.url === '/share') {
          const a = MOCK_ACCOUNTS.find((x) => x.abhaNumber === body.abhaNumber) ?? MOCK_ACCOUNTS[1];
          const status = await abdm.sendShare(a, { counter: body.counter });
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status }));
        } else if (req.url === '/grant') {
          const id = await abdm.grant(String(body.consentRequestId), body.careContexts);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ consentId: id }));
        } else if (req.url === '/study') {
          pacs.addStudy(String(body.accession), String(body.uid ?? `1.2.826.0.1.3680043.8.498.${Date.now()}`), body.series, body.instances);
          res.writeHead(200).end('{}');
        } else if (req.url === '/state') {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ linked: abdm.linkedCareContexts, shareAcks: abdm.shareAcks.length, pacsQueries: pacs.queries.length }));
        } else res.writeHead(404).end();
      } catch (e) {
        res.writeHead(500).end(String((e as Error).message));
      }
    });
  })
  .listen(4612, '127.0.0.1');
