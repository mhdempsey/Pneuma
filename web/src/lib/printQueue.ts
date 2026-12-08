import { randomUUID } from 'crypto';
import { Redis } from '@upstash/redis';
import { del, get, list, put } from '@vercel/blob';

export type Tier = 'friend' | 'public';

export type QueuedPrintJob = {
  name: string;
  message: string | null;
  imageBase64: string | null;
  tier: Tier;
  createdAt: string;
};

type QueueProvider = 'redis' | 'blob';

const REDIS_QUEUE_KEY = 'pneuma:print-queue';
const BLOB_QUEUE_PREFIX = 'print-queue/';

function redisConfig(): { url: string; token: string } | null {
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return url && token ? { url, token } : null;
}

function hasBlobConfig(): boolean {
  return Boolean(
    (process.env.BLOB_READ_WRITE_TOKEN || '').trim()
      || ((process.env.VERCEL_OIDC_TOKEN || '').trim() && (process.env.BLOB_STORE_ID || '').trim())
  );
}

async function enqueueToRedis(job: QueuedPrintJob, config: { url: string; token: string }): Promise<boolean> {
  try {
    const redis = new Redis(config);
    await redis.lpush(REDIS_QUEUE_KEY, JSON.stringify(job));
    return true;
  } catch (err) {
    console.error('[redis] Enqueue failed:', err);
    return false;
  }
}

async function enqueueToBlob(job: QueuedPrintJob): Promise<boolean> {
  if (!hasBlobConfig()) return false;

  try {
    const timestamp = Date.now().toString().padStart(13, '0');
    await put(`${BLOB_QUEUE_PREFIX}${timestamp}-${randomUUID()}.json`, JSON.stringify(job), {
      access: 'private',
      addRandomSuffix: false,
      contentType: 'application/json',
    });
    return true;
  } catch (err) {
    console.error('[blob-queue] Enqueue failed:', err);
    return false;
  }
}

export async function enqueuePrintJob(job: QueuedPrintJob): Promise<QueueProvider | null> {
  const redis = redisConfig();
  if (redis && await enqueueToRedis(job, redis)) return 'redis';
  if (await enqueueToBlob(job)) return 'blob';
  return null;
}

async function drainRedis(config: { url: string; token: string }): Promise<string[]> {
  const redis = new Redis(config);
  const len = await redis.llen(REDIS_QUEUE_KEY);
  if (len === 0) return [];

  const jobs: string[] = [];
  for (let i = 0; i < len; i++) {
    const job = await redis.rpop(REDIS_QUEUE_KEY);
    if (job) jobs.push(typeof job === 'string' ? job : JSON.stringify(job));
  }
  return jobs;
}

async function drainBlob(): Promise<string[]> {
  if (!hasBlobConfig()) return [];

  const blobs = [];
  let cursor: string | undefined;
  do {
    const page = await list({ prefix: BLOB_QUEUE_PREFIX, limit: 1000, cursor });
    blobs.push(...page.blobs);
    cursor = page.cursor;
  } while (cursor);

  const jobs: string[] = [];
  const drainedPathnames: string[] = [];
  for (const blob of blobs.sort((a, b) => a.pathname.localeCompare(b.pathname))) {
    const result = await get(blob.pathname, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) continue;

    jobs.push(await new Response(result.stream).text());
    drainedPathnames.push(blob.pathname);
  }

  if (drainedPathnames.length > 0) {
    await del(drainedPathnames);
  }

  return jobs;
}

export async function drainPrintJobs(): Promise<{ jobs: string[]; provider: QueueProvider | null }> {
  const redis = redisConfig();
  if (redis) {
    try {
      return { jobs: await drainRedis(redis), provider: 'redis' };
    } catch (err) {
      console.error('[redis] Queue drain failed:', err);
    }
  }

  if (hasBlobConfig()) {
    return { jobs: await drainBlob(), provider: 'blob' };
  }

  return { jobs: [], provider: null };
}
