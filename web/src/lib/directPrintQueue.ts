import { createHash, randomBytes } from 'node:crypto';
import { del, get, put, BlobError, BlobPreconditionFailedError } from '@vercel/blob';
import { setTimeout as delay } from 'node:timers/promises';
import type { Tier } from './printQueue';
import type { PrintResult } from './printerProtocol';

export type CloudJob = {
  id: string;
  name: string;
  message: string | null;
  tier: Tier;
  has_image: boolean;
  created_at: string;
  printed_at: string | null;
  status: 'pending' | 'printing' | 'printed' | 'failed';
  attempts: number;
  error: string | null;
  receiptPath: string;
  claimedAt?: number;
  retryAfter?: number;
};

export type QueueState = { jobs: CloudJob[]; cooldowns: Record<string, number> };
export class QueueError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}

function prefix() {
  const environment = process.env.VERCEL_ENV || 'development';
  // Preview deployments never consume the production printer's queue.
  const namespace = environment === 'preview' ? `preview-${process.env.VERCEL_URL || 'local'}` : environment;
  return `pneuma-direct/${namespace}/`;
}

function storage() {
  return { token: process.env.PRINTER_BLOB_READ_WRITE_TOKEN || process.env.BLOB_READ_WRITE_TOKEN };
}

export function addJob(state: QueueState, job: CloudJob, sender: string | null, cooldown: number, now: number) {
  if (state.jobs.some((existing) => existing.id === job.id)) return;
  if (state.jobs.filter((existing) => existing.status === 'pending' || existing.status === 'printing').length >= 100) {
    throw new QueueError('printer queue is full; try again later', 429);
  }
  for (const [key, last] of Object.entries(state.cooldowns)) {
    if (now - last > 60_000) delete state.cooldowns[key];
  }
  if (sender && state.cooldowns[sender] !== undefined && now - state.cooldowns[sender] < cooldown * 1000) {
    throw new QueueError(`please wait ${cooldown} seconds between prints`, 429);
  }
  if (sender) state.cooldowns[sender] = now;
  state.jobs.push(job);
}

export function claimJob(state: QueueState, now: number): CloudJob | null {
  const active = state.jobs.find((job) => job.status === 'printing');
  if (active) {
    if (now - (active.claimedAt ?? now) < 120_000) return null;
    active.status = 'failed';
    active.error = 'Printer confirmation was not received; this receipt may have printed.';
  }
  const job = state.jobs.find((candidate) => candidate.status === 'pending' && (candidate.retryAfter || 0) <= now);
  if (!job) return null;
  job.status = 'printing';
  job.claimedAt = now;
  job.attempts++;
  return job;
}

export function recordResult(state: QueueState, result: PrintResult, now: number) {
  const job = state.jobs.find((candidate) => candidate.id === result.id);
  if (!job || job.status === 'printed' || (job.status !== 'printing' && job.status !== 'failed')) return;
  if (result.success) {
    job.status = 'printed';
    job.printed_at = new Date(now).toISOString().replace('T', ' ').slice(0, 19);
    job.error = null;
  } else if (['EPTR_REC_EMPTY', 'EPTR_COVER_OPEN'].includes(result.code)) {
    job.status = 'pending';
    job.retryAfter = now + 30_000;
    job.error = result.code;
  } else {
    job.status = 'failed';
    job.error = result.code || 'Printer reported a print failure.';
  }
}

async function readState(): Promise<{ state: QueueState; etag?: string }> {
  // Compressed responses have weak ETags, which cannot be used for conditional writes.
  const result = await get(`${prefix()}index.json`, {
    ...storage(), access: 'private', useCache: false, headers: { 'Accept-Encoding': 'identity' },
  });
  if (!result) return { state: { jobs: [], cooldowns: {} } };
  if (result.statusCode !== 200 || !result.stream) throw new Error('Unable to read print queue');
  const state = JSON.parse(await new Response(result.stream).text()) as QueueState;
  if (!Array.isArray(state.jobs) || !state.cooldowns) throw new Error('Invalid print queue');
  return { state, etag: result.blob.etag };
}

async function updateState<T>(change: (state: QueueState) => T): Promise<T> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { state, etag } = await readState();
    const before = JSON.stringify(state);
    const value = change(state);
    const after = JSON.stringify(state);
    if (before === after) return value;
    try {
      await put(`${prefix()}index.json`, after, {
        ...storage(),
        access: 'private', addRandomSuffix: false, contentType: 'application/json',
        cacheControlMaxAge: 0, allowOverwrite: Boolean(etag), ...(etag ? { ifMatch: etag } : {}),
      });
      return value;
    } catch (error) {
      const conflict = error instanceof BlobPreconditionFailedError
        || (error instanceof BlobError && error.message.includes('conflicting operation against this resource'));
      if (!conflict) {
        // Two requests may both initialize an empty queue. The second writer must retry.
        if (etag || !(await readState()).etag) throw error;
      }
      await delay(Math.min(1000, 100 * 2 ** attempt) + Math.floor(Math.random() * 100));
    }
  }
  throw new QueueError('printer queue is busy; try again', 503);
}

export async function enqueueDirectPrint(input: {
  name: string; message: string | null; tier: Tier; hasImage: boolean;
  receipt: string; createdAt: string; sender?: string; cooldown?: number; id?: string;
}) {
  const id = input.id || randomBytes(12).toString('hex');
  const receiptPath = `${prefix()}jobs/${id}.xml`;
  // Store the receipt before publishing it in the queue. It remains available after delivery.
  await put(receiptPath, input.receipt, {
    ...storage(),
    access: 'private', addRandomSuffix: false, allowOverwrite: true,
    contentType: 'text/xml', cacheControlMaxAge: 0,
  });
  const sender = input.sender ? createHash('sha256').update(`${process.env.SERVER_AUTH_TOKEN}:${input.sender}`).digest('hex') : null;
  const job: CloudJob = {
    id, name: input.name, message: input.message, tier: input.tier, has_image: input.hasImage,
    created_at: new Date(input.createdAt).toISOString().replace('T', ' ').slice(0, 19),
    printed_at: null, status: 'pending', attempts: 0, error: null, receiptPath,
  };
  try {
    await updateState((state) => addJob(state, job, sender, input.cooldown || 0, Date.now()));
  } catch (error) {
    // Only remove a receipt known to have been rejected; ambiguous storage failures may have committed.
    if (error instanceof QueueError && error.status === 429 && !input.id) {
      await del(receiptPath, storage()).catch(() => {});
    }
    throw error;
  }
  return id;
}

export async function nextDirectPrint(): Promise<{ id: string; receipt: string } | null> {
  const job = await updateState((state) => claimJob(state, Date.now()));
  if (!job) return null;
  try {
    const result = await get(job.receiptPath, { ...storage(), access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) throw new Error('Receipt is unavailable');
    return { id: job.id, receipt: await new Response(result.stream).text() };
  } catch (error) {
    // No response has been sent to the printer yet, so returning this job to the queue is safe.
    await updateState((state) => {
      const stored = state.jobs.find((candidate) => candidate.id === job.id);
      if (stored?.status === 'printing' && stored.claimedAt === job.claimedAt) stored.status = 'pending';
    });
    throw error;
  }
}

export async function acknowledgeDirectPrint(results: PrintResult[]) {
  await updateState((state) => { for (const result of results) recordResult(state, result, Date.now()); });
}

// Cutover helper for historical records, which must never be printed again.
export async function importCloudHistory(jobs: Omit<CloudJob, 'receiptPath'>[]) {
  if (jobs.some((job) => !['printed', 'failed'].includes(job.status))) throw new Error('Only completed history can be imported');
  await updateState((state) => {
    for (const job of jobs) {
      if (!state.jobs.some((existing) => existing.id === job.id)) state.jobs.push({ ...job, receiptPath: '' });
    }
    state.jobs.sort((a, b) => a.created_at.localeCompare(b.created_at));
  });
}

export async function cloudArchive() {
  const { state } = await readState();
  return {
    total: state.jobs.length,
    jobs: state.jobs.slice().reverse().map(({ receiptPath, claimedAt, retryAfter, ...job }) => {
      void receiptPath; void claimedAt; void retryAfter;
      return { ...job, has_image: Number(job.has_image) };
    }),
  };
}
