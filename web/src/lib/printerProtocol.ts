import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import sharp from 'sharp';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

const REALM = 'Pneuma';
const WIDTH = 576;
const MAX_HEIGHT = 1200;
const md5 = (value: string) => createHash('md5').update(value).digest('hex');

function equal(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function password() {
  return (process.env.PRINTER_AUTH_PASSWORD || '').trim();
}

export function createDigestChallenge(): string {
  const payload = `${Date.now()}:${randomBytes(12).toString('hex')}`;
  const signature = createHmac('sha256', password()).update(payload).digest('hex');
  const nonce = Buffer.from(`${payload}:${signature}`).toString('base64');
  return `Digest realm="${REALM}", nonce="${nonce}", algorithm=MD5, qop="auth"`;
}

export function authorizePrinter(header: string | null, method: string, uri: string): boolean {
  const secret = password();
  if (!secret || !header?.startsWith('Digest ')) return false;
  const fields: Record<string, string> = {};
  for (const match of header.slice(7).matchAll(/(\w+)\s*=\s*(?:"([^"\\]*)"|([^,\s]+))/g)) {
    if (fields[match[1]] !== undefined) return false;
    fields[match[1]] = match[2] ?? match[3];
  }
  const { username, realm, nonce, response, qop, nc, cnonce } = fields;
  if (username !== (process.env.PRINTER_ID || 'pneuma').trim() || realm !== REALM
    || fields.uri !== uri || qop !== 'auth' || !/^[\da-fA-F]{8}$/.test(nc || '')
    || parseInt(nc, 16) === 0 || !cnonce || !/^[\da-fA-F]{32}$/.test(response || '')
    || (fields.algorithm && fields.algorithm.toUpperCase() !== 'MD5')) return false;

  const decoded = Buffer.from(nonce || '', 'base64').toString();
  const [timestamp, random, signature] = decoded.split(':');
  const age = Date.now() - Number(timestamp);
  if (!/^\d+$/.test(timestamp || '') || !/^[\da-f]{24}$/.test(random || '')
    || !/^[\da-f]{64}$/.test(signature || '') || age < 0 || age > 5 * 60_000) return false;
  const expectedSignature = createHmac('sha256', secret).update(`${timestamp}:${random}`).digest('hex');
  if (!equal(signature, expectedSignature)) return false;
  const expected = md5(`${md5(`${username}:${REALM}:${secret}`)}:${nonce}:${nc}:${cnonce}:auth:${md5(`${method}:${uri}`)}`);
  return equal(response.toLowerCase(), expected);
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function printable(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"').replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...').replace(/\u00a0/g, ' ')
    .replace(/[^\x20-\x7e\n]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

function wrap(text: string): string {
  return text.split('\n').map(line => {
    const result: string[] = [];
    let current = '';
    for (const word of line.split(/ +/)) {
      if (current && current.length + word.length + 1 > 48) {
        result.push(current);
        current = '';
      }
      current += `${current ? ' ' : ''}${word}`;
      while (current.length > 48) {
        result.push(current.slice(0, 48));
        current = current.slice(48);
      }
    }
    result.push(current);
    return result.join('\n');
  }).join('\n');
}

async function imageXml(buffer: Buffer): Promise<string> {
  const input = sharp(buffer, { limitInputPixels: 20_000_000 });
  const meta = await input.metadata();
  let { width, height } = meta;
  if (!width || !height) throw new Error('invalid image');
  if (meta.orientation && meta.orientation >= 5) [width, height] = [height, width];
  const outputHeight = Math.min(MAX_HEIGHT, Math.max(1, Math.round(WIDTH * height / width)));
  const { data, info } = await input.rotate().resize(WIDTH)
    .extract({ left: 0, top: 0, width: WIDTH, height: outputHeight })
    .flatten({ background: '#ffffff' }).grayscale().raw().toBuffer({ resolveWithObject: true });
  const pixels = new Float32Array(data);
  const bitmap = Buffer.alloc(WIDTH / 8 * info.height);
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x;
      const black = pixels[i] < 128;
      if (black) bitmap[y * WIDTH / 8 + (x >> 3)] |= 1 << (7 - x % 8);
      const error = pixels[i] - (black ? 0 : 255);
      if (x + 1 < WIDTH) pixels[i + 1] += error * 7 / 16;
      if (y + 1 < info.height) {
        if (x > 0) pixels[i + WIDTH - 1] += error * 3 / 16;
        pixels[i + WIDTH] += error * 5 / 16;
        if (x + 1 < WIDTH) pixels[i + WIDTH + 1] += error / 16;
      }
    }
  }
  return `<image width="${WIDTH}" height="${info.height}" color="color_1" mode="mono">${bitmap.toString('base64')}</image>`;
}

export async function buildReceiptXml(input: {
  name: string;
  message: string | null;
  createdAt: string;
  imageBuffer?: Buffer;
}): Promise<string> {
  const date = new Date(input.createdAt).toLocaleString('en-US', {
    timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  });
  const photo = input.imageBuffer ? await imageXml(input.imageBuffer) : '';
  return `<epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">`
    + `<text lang="en" font="font_a" align="left"/><feed line="1"/><text em="true"/>`
    + `<text>${escapeXml(date)}\nfrom: ${escapeXml(printable(input.name) || 'anon')}\n</text><text em="false"/><feed line="1"/>`
    + (input.message ? `<text>${escapeXml(wrap(printable(input.message)))}\n</text><feed line="1"/>` : '')
    + photo + `<feed line="1"/><text align="center"/><text>· · ·\npneuma\n</text><feed line="4"/><cut type="feed"/></epos-print>`;
}

export function buildPrintResponse(id: string, receipt: string): string {
  return '<?xml version="1.0" encoding="utf-8"?>'
    + '<PrintRequestInfo Version="2.00"><ePOSPrint><Parameter><devid>local_printer</devid>'
    + `<timeout>10000</timeout><printjobid>${escapeXml(id)}</printjobid></Parameter>`
    + `<PrintData>${receipt}</PrintData></ePOSPrint></PrintRequestInfo>`;
}

export type PrintResult = { id: string; success: boolean; code: string };

export function parsePrintResults(xml: string): PrintResult[] {
  if (xml.length > 64_000 || /<!DOCTYPE|<!ENTITY/i.test(xml) || XMLValidator.validate(xml) !== true) {
    throw new Error('invalid printer result XML');
  }
  const parsed = new XMLParser({ ignoreAttributes: false, parseTagValue: false, processEntities: false }).parse(xml);
  const info = parsed.PrintResponseInfo;
  if (!info || info['@_Version'] !== '2.00') throw new Error('unsupported printer result');
  if (!info.ePOSPrint) return [];
  const results: { Parameter?: { devid?: string; printjobid?: string };
    PrintResponse?: { response?: { '@_success'?: string; '@_code'?: string } } }[] =
    Array.isArray(info.ePOSPrint) ? info.ePOSPrint : [info.ePOSPrint];
  return results.map(result => {
    const id = result.Parameter?.printjobid;
    const response = result.PrintResponse?.response;
    if (result.Parameter?.devid !== 'local_printer' || typeof id !== 'string'
      || !/^[a-zA-Z0-9_-]{1,30}$/.test(id) || !response
      || !['true', 'false'].includes(response['@_success'] || '')) throw new Error('invalid printer result');
    return { id, success: response['@_success'] === 'true', code: String(response['@_code'] || '') };
  });
}
