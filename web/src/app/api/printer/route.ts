import { NextRequest } from 'next/server';
import { acknowledgeDirectPrint, nextDirectPrint } from '@/lib/directPrintQueue';
import { authorizePrinter, buildPrintResponse, createDigestChallenge, parsePrintResults } from '@/lib/printerProtocol';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Content-Type': 'text/xml; charset=utf-8', 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  if (process.env.PRINT_DELIVERY_MODE !== 'direct' || !process.env.PRINTER_AUTH_PASSWORD) {
    return new Response('', { status: 503, headers });
  }
  const uri = request.nextUrl.pathname + request.nextUrl.search;
  if (!authorizePrinter(request.headers.get('authorization'), 'POST', uri)) {
    return new Response('', { status: 401, headers: { ...headers, 'WWW-Authenticate': createDigestChallenge() } });
  }
  if (Number(request.headers.get('content-length')) > 65_536) return new Response('', { status: 413, headers });
  const body = await request.text();
  if (Buffer.byteLength(body) > 65_536) return new Response('', { status: 413, headers });
  const form = new URLSearchParams(body);
  if (form.get('ID') && form.get('ID') !== (process.env.PRINTER_ID || 'pneuma')) {
    return new Response('', { status: 400, headers });
  }
  try {
    if (form.get('ConnectionType') === 'GetRequest') {
      const job = await nextDirectPrint();
      return new Response(job ? buildPrintResponse(job.id, job.receipt) : '', { headers });
    }
    if (form.get('ConnectionType') === 'SetResponse') {
      let results;
      try { results = parsePrintResults(form.get('ResponseFile') || ''); }
      catch { return new Response('', { status: 400, headers }); }
      await acknowledgeDirectPrint(results);
      return new Response('', { headers });
    }
    return new Response('', { status: 400, headers });
  } catch (error) {
    console.error('Direct print queue unavailable:', error instanceof Error ? error.message : 'unknown error');
    return new Response('', { status: 503, headers });
  }
}
