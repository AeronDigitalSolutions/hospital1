import { prisma } from '@chikitsaalye/database';
import { env } from '@chikitsaalye/config';
import { IntegrationError, httpJson } from '../http.js';
import { enqueue, registerHandler } from '../outbox.js';

/**
 * PACS link over DICOMweb (QIDO-RS). The modality sends images to the PACS tagged with our
 * accession number; we look the study up by that number to learn its Study Instance UID, and
 * open it in the PACS's web viewer. Works with Orthanc, dcm4chee and other DICOMweb servers.
 */

export const pacsEnabled = () => env.PACS_MODE === 'dicomweb' && !!env.PACS_DICOMWEB_URL;

export function viewerUrl(studyUid: string | null | undefined) {
  if (!studyUid || !env.PACS_VIEWER_URL) return null;
  return env.PACS_VIEWER_URL.replace('{studyUid}', encodeURIComponent(studyUid));
}

type DicomJson = Record<string, { vr?: string; Value?: unknown[] }>;
const tag = (d: DicomJson, t: string) => d?.[t]?.Value?.[0];

export interface PacsStudy {
  studyUid: string;
  seriesCount: number | null;
  instanceCount: number | null;
  modalities: string[];
  studyDate: string | null;
}

export function parseStudies(body: unknown): PacsStudy[] {
  if (!Array.isArray(body)) return [];
  return (body as DicomJson[])
    .map((d) => ({
      studyUid: String(tag(d, '0020000D') ?? ''),
      seriesCount: Number(tag(d, '00201206')) || null,
      instanceCount: Number(tag(d, '00201208')) || null,
      modalities: ((d['00080061']?.Value as string[] | undefined) ?? []).map(String),
      studyDate: tag(d, '00080020') ? String(tag(d, '00080020')) : null,
    }))
    .filter((s) => /^[0-9.]{3,64}$/.test(s.studyUid));
}

export async function findStudiesByAccession(accession: string): Promise<PacsStudy[]> {
  if (!pacsEnabled()) throw new IntegrationError('PACS is not configured (PACS_MODE=off)', false);
  const base = env.PACS_DICOMWEB_URL!.replace(/\/$/, '');
  const headers: Record<string, string> = {};
  if (env.PACS_USERNAME) headers.Authorization = `Basic ${Buffer.from(`${env.PACS_USERNAME}:${env.PACS_PASSWORD ?? ''}`).toString('base64')}`;
  const qs = new URLSearchParams({ AccessionNumber: accession, includefield: '00201206,00201208,00080061' });
  const res = await httpJson(`${base}/studies?${qs}`, { headers, accept: 'application/dicom+json', timeoutMs: 10000 });
  // QIDO answers 204 No Content when nothing matches.
  return res.status === 204 ? [] : parseStudies(res.body);
}

/** Looks the order's images up in the PACS and records what it found. */
export async function refreshImages(radiologyOrderId: string) {
  const o = await prisma.radiologyOrder.findUnique({ where: { id: radiologyOrderId } });
  if (!o) throw new IntegrationError('Imaging order no longer exists', false);
  if (!o.accessionNumber) throw new IntegrationError('The study has no accession number yet (not started)', false);
  const studies = await findStudiesByAccession(o.accessionNumber);
  if (!studies.length) return { found: false as const, order: o };
  if (studies.length > 1) throw new IntegrationError(`The PACS has ${studies.length} studies with accession ${o.accessionNumber}; resolve the duplicate in the PACS`, false);
  const s = studies[0];
  const order = await prisma.radiologyOrder.update({
    where: { id: o.id },
    data: { dicomStudyUid: s.studyUid, pacsSeriesCount: s.seriesCount, pacsInstanceCount: s.instanceCount, imagesAvailableAt: o.imagesAvailableAt ?? new Date() },
  });
  return { found: true as const, order, study: s };
}

registerHandler('PACS_STUDY_LOOKUP', async (payload: { radiologyOrderId: string }) => {
  const out = await refreshImages(payload.radiologyOrderId);
  // Images usually reach the PACS a few minutes after the scan; a miss is retried with backoff.
  if (!out.found) throw new IntegrationError('Images are not in the PACS yet', true);
  return { status: 'SUCCEEDED', result: { studyUid: out.study.studyUid, series: out.study.seriesCount, instances: out.study.instanceCount } };
});

/** Queued when a study is started at the modality. Never throws into the clinical flow. */
export async function queueStudyLookup(radiologyOrderId: string, patientId: string, userId?: string | null) {
  if (!pacsEnabled()) return;
  try {
    await enqueue({ target: 'PACS', kind: 'PACS_STUDY_LOOKUP', payload: { radiologyOrderId }, dedupeKey: `pacs:${radiologyOrderId}`, patientId, createdById: userId ?? null, maxAttempts: 10, delaySeconds: 60 });
  } catch (e) {
    console.error('[PACS] could not queue study lookup:', (e as Error).message);
  }
}
