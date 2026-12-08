import { NextRequest, NextResponse } from 'next/server';
import { drainPrintJobs } from '@/lib/printQueue';

const SERVER_AUTH_TOKEN = (process.env.SERVER_AUTH_TOKEN || '').trim();

function getErrorDetails(err: unknown): { message: string; cause?: string; code?: string } {
  if (!(err instanceof Error)) {
    return { message: String(err) };
  }

  const details: { message: string; cause?: string; code?: string } = { message: err.message };
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause instanceof Error) {
    details.cause = cause.message;
    const code = (cause as NodeJS.ErrnoException).code;
    if (code) details.code = code;
  }
  return details;
}

/**
 * GET /api/queue — returns and removes queued messages from durable storage.
 * Called by the print server when it comes back online.
 * Requires Bearer auth.
 */
export async function GET(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  if (!SERVER_AUTH_TOKEN || !authHeader || authHeader !== `Bearer ${SERVER_AUTH_TOKEN}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // The old Mac worker must not consume jobs after the printer takes over.
  if (process.env.PRINT_DELIVERY_MODE === 'direct') return NextResponse.json({ jobs: [], queue: 'direct' });

  try {
    const { jobs, provider } = await drainPrintJobs();
    return NextResponse.json({ jobs, queue: provider });
  } catch (err) {
    const details = getErrorDetails(err);
    console.error('Queue drain error:', details);
    return NextResponse.json({ error: 'queue error' }, { status: 500 });
  }
}
