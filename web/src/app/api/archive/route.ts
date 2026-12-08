import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createHmac } from 'node:crypto';
import { cloudArchive } from '@/lib/directPrintQueue';

const PRINT_SERVER_URL = (process.env.PRINT_SERVER_URL || '').trim();
const SERVER_AUTH_TOKEN = (process.env.SERVER_AUTH_TOKEN || '').trim();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();
// Browser sessions must never receive the credential used by the print server.
const ADMIN_SESSION_TOKEN = SERVER_AUTH_TOKEN
  ? createHmac('sha256', SERVER_AUTH_TOKEN).update('pneuma:archive-session:v1').digest('hex') : '';

export async function GET(request: NextRequest) {
  // Check for admin cookie
  const cookieStore = await cookies();
  const adminToken = cookieStore.get('pneuma-admin')?.value;

  if (!ADMIN_SESSION_TOKEN || adminToken !== ADMIN_SESSION_TOKEN) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  try {
    if (process.env.PRINT_DELIVERY_MODE === 'direct') {
      return NextResponse.json(await cloudArchive(), { headers: { 'Cache-Control': 'no-store' } });
    }
    const res = await fetch(`${PRINT_SERVER_URL}/archive`, {
      headers: { Authorization: `Bearer ${SERVER_AUTH_TOKEN}` },
    });

    if (!res.ok) {
      return NextResponse.json({ error: 'failed to fetch archive' }, { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'print server unreachable' }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (typeof body?.password !== 'string') {
    return NextResponse.json({ error: 'invalid login' }, { status: 400 });
  }
  const password = body.password.trim();

  if (!ADMIN_PASSWORD || !SERVER_AUTH_TOKEN || password !== ADMIN_PASSWORD) {
    return NextResponse.json({ error: 'wrong password' }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set('pneuma-admin', ADMIN_SESSION_TOKEN, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    maxAge: 60 * 60 * 24 * 30, // 30 days
    path: '/',
  });

  return response;
}
