import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import sharp from 'sharp';
import {
  buildReceiptXml,
  buildPrintResponse,
  createDigestChallenge,
  authorizePrinter,
  parsePrintResults,
} from '../src/lib/printerProtocol';

process.env.PRINTER_ID = 'pneuma';
process.env.PRINTER_AUTH_PASSWORD = 'test-only-password';

const md5 = (value: string) => createHash('md5').update(value).digest('hex');

function authorization(nonce: string, uri = '/api/printer') {
  const response = md5(`${md5('pneuma:Pneuma:test-only-password')}:${nonce}:00000001:test-client:auth:${md5(`POST:${uri}`)}`);
  return `Digest username="pneuma", realm="Pneuma", nonce="${nonce}", uri="${uri}", qop=auth, nc=00000001, cnonce="test-client", response="${response}"`;
}

test('printer authentication accepts a correct Digest response and rejects a forged nonce', () => {
  const nonce = /nonce="([^"]+)"/.exec(createDigestChallenge())![1];
  assert.equal(authorizePrinter(authorization(nonce), 'POST', '/api/printer'), true);
  assert.equal(authorizePrinter(authorization('forged'), 'POST', '/api/printer'), false);
  assert.equal(authorizePrinter(null, 'POST', '/api/printer'), false);
});

test('printer authentication cannot be reused for another request path or method', () => {
  const nonce = /nonce="([^"]+)"/.exec(createDigestChallenge())![1];
  assert.equal(authorizePrinter(authorization(nonce), 'POST', '/api/queue'), false);
  assert.equal(authorizePrinter(authorization(nonce), 'GET', '/api/printer'), false);
});

test('receipt text is XML escaped and cannot inject printer commands', async () => {
  const xml = await buildReceiptXml({
    name: 'A & B',
    message: '<cut type="feed"/> & hello',
    createdAt: '2026-10-11T14:00:00Z',
  });
  assert.ok(xml.includes('A &amp; B'));
  assert.ok(xml.includes('&lt;cut type=&quot;feed&quot;/&gt; &amp; hello'));
  assert.equal((xml.match(/<cut /g) || []).length, 1);
  assert.ok(xml.includes('10:00 AM'));
});

test('print response carries the durable job ID and targets the local printer', () => {
  const xml = buildPrintResponse('abc123', '<epos-print/>');
  assert.ok(xml.includes('Version="2.00"'));
  assert.ok(xml.includes('<printjobid>abc123</printjobid>'));
  assert.ok(xml.includes('<devid>local_printer</devid>'));
  assert.ok(xml.includes('<PrintData><epos-print/></PrintData>'));
});

test('result callbacks identify both successful and unsuccessful jobs', () => {
  const xml = '<PrintResponseInfo Version="2.00"><ePOSPrint><Parameter><devid>local_printer</devid><printjobid>abc123</printjobid></Parameter><PrintResponse><response success="true" code="" status="2"/></PrintResponse></ePOSPrint><ePOSPrint><Parameter><devid>local_printer</devid><printjobid>def456</printjobid></Parameter><PrintResponse><response success="false" code="EPTR_REC_EMPTY" status="32"/></PrintResponse></ePOSPrint></PrintResponseInfo>';
  assert.deepEqual(parsePrintResults(xml), [
    { id: 'abc123', success: true, code: '' },
    { id: 'def456', success: false, code: 'EPTR_REC_EMPTY' },
  ]);
});

test('malformed and entity-bearing result callbacks are rejected', () => {
  assert.throws(() => parsePrintResults('<PrintResponseInfo>'));
  assert.throws(() => parsePrintResults('<!DOCTYPE x [<!ENTITY secret SYSTEM "file:///etc/passwd">]><PrintResponseInfo/>'));
});

test('photos use the Epson monochrome bit order and transparent pixels print white', async () => {
  for (const [background, expected] of [['black', 255], ['white', 0], ['#ffffff00', 0]] as const) {
    const buffer = await sharp({ create: { width: 576, height: 8, channels: 4, background } }).png().toBuffer();
    const xml = await buildReceiptXml({ name: 'test', message: null, createdAt: '2026-10-11T14:00:00Z', imageBuffer: buffer });
    const encoded = /<image width="576" height="8"[^>]*>([^<]+)<\/image>/.exec(xml)![1];
    const bitmap = Buffer.from(encoded, 'base64');
    assert.equal(bitmap.length, 576 / 8 * 8);
    assert.ok(bitmap.every((byte) => byte === expected));
  }
});

test('tall photos are cropped to the receipt limit and invalid files are rejected', async () => {
  const imageBuffer = await sharp({ create: { width: 576, height: 1400, channels: 3, background: 'white' } }).png().toBuffer();
  const xml = await buildReceiptXml({ name: 'test', message: null, createdAt: '2026-10-11T14:00:00Z', imageBuffer });
  assert.ok(xml.includes('height="1200"'));
  await assert.rejects(buildReceiptXml({ name: 'test', message: null, createdAt: '2026-10-11T14:00:00Z', imageBuffer: Buffer.from('not an image') }));
});
