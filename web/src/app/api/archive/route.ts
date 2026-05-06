import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

const PRINT_SERVER_URL = (process.env.PRINT_SERVER_URL || '').trim();
const SERVER_AUTH_TOKEN = (process.env.SERVER_AUTH_TOKEN || '').trim();
const ADMIN_PASSWORD = (process.env.ADMIN_PASSWORD || '').trim();

export async function GET(request: NextRequest) {
  // Check for admin cookie
  const cookieStore = await cookies();
  const adminToken = cookieStore.get('pneuma-admin')?.value;

  if (adminToken !== SERVER_AUTH_TOKEN) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  try {
    const res = await fetch(`${PRINT_SERVER_URL}/archive`, {
      headers: { Authorization: `Bearer ${SERVER_AUTH_TOKEN}` },
    });

    if (!res.ok) {
      return NextResponse.json({ error: 'failed to fetch archive' }, { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch {
    return NextResponse.json({ error: 'print server unreachable' }, { status: 502 });
  }
}

export async function POST(request: NextRequest) {
  const body = await request.json();
  const password = (body.password || '').trim();

  if (password !== ADMIN_PASSWORD) {
    return NextResponse.json({ error: 'wrong password' }, { status: 401 });
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set('pneuma-admin', SERVER_AUTH_TOKEN, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    maxAge: 60 * 60 * 24 * 30, // 30 days
    path: '/',
  });

  return response;
}
