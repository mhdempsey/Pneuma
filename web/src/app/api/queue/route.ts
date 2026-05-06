import { NextRequest, NextResponse } from 'next/server';
import { Redis } from '@upstash/redis';

const SERVER_AUTH_TOKEN = (process.env.SERVER_AUTH_TOKEN || '').trim();

/**
 * GET /api/queue — returns and removes all queued messages from Redis.
 * Called by the print server when it comes back online.
 * Requires Bearer auth.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!authHeader || authHeader !== `Bearer ${SERVER_AUTH_TOKEN}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) {
    return NextResponse.json({ jobs: [] });
  }

  try {
    const redis = new Redis({ url, token });

    // Get queue length
    const len = await redis.llen('pneuma:print-queue');
    if (len === 0) {
      return NextResponse.json({ jobs: [] });
    }

    // Pop all items (oldest first — they were LPUSH'd so oldest is at the right)
    const jobs: string[] = [];
    for (let i = 0; i < len; i++) {
      const job = await redis.rpop('pneuma:print-queue');
      if (job) jobs.push(typeof job === 'string' ? job : JSON.stringify(job));
    }

    return NextResponse.json({ jobs });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('Queue drain error:', msg);
    return NextResponse.json({ error: 'queue error', detail: msg }, { status: 500 });
  }
}
