import { NextRequest, NextResponse } from 'next/server';
import { enqueuePrintJob, type Tier } from '@/lib/printQueue';
import { enqueueDirectPrint, QueueError } from '@/lib/directPrintQueue';
import { buildReceiptXml } from '@/lib/printerProtocol';

export const runtime = 'nodejs';

const PRINT_SERVER_URL = (process.env.PRINT_SERVER_URL || '').trim();
const FRIEND_PASSCODE = (process.env.FRIEND_PASSCODE || '').trim();
const PUBLIC_PASSCODE = (process.env.PUBLIC_PASSCODE || '').trim();
const SERVER_AUTH_TOKEN = (process.env.SERVER_AUTH_TOKEN || '').trim();

const TIER_CONFIG = {
  friend: { cooldownSeconds: 3, maxMessageLength: 1500, maxImageSize: 4 * 1024 * 1024 },
  public: { cooldownSeconds: 10, maxMessageLength: 500, maxImageSize: 3 * 1024 * 1024 },
} as const;

async function fallbackToQueue(
  name: string,
  message: string | null,
  image: File | null,
  tier: Tier,
  config: typeof TIER_CONFIG[Tier],
) {
  let imageBase64: string | null = null;
  if (image) {
    try {
      const bytes = await image.arrayBuffer();
      imageBase64 = Buffer.from(bytes).toString('base64');
    } catch {
      // image unreadable — queue without it
    }
  }

  const queueProvider = await enqueuePrintJob({
    name,
    message: message?.trim() || null,
    imageBase64,
    tier,
    createdAt: new Date().toISOString(),
  });

  if (queueProvider) {
    return NextResponse.json({
      status: 'queued',
      tier,
      cooldownSeconds: config.cooldownSeconds,
      queue: queueProvider,
    });
  }

  return NextResponse.json(
    { error: 'print server unreachable' },
    { status: 502 }
  );
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();

    const nameField = formData.get('name');
    const messageField = formData.get('message');
    const passcodeField = formData.get('passcode');
    const imageField = formData.get('image');
    if ((nameField !== null && typeof nameField !== 'string')
      || (messageField !== null && typeof messageField !== 'string')
      || typeof passcodeField !== 'string'
      || (imageField !== null && !(imageField instanceof File))) {
      return NextResponse.json({ error: 'invalid submission' }, { status: 400 });
    }
    const name = (nameField || 'anon').slice(0, 50);
    const message = messageField;
    const passcode = passcodeField;
    const image = imageField;

    // Validate passcode
    if (!passcode) {
      return NextResponse.json({ error: 'passcode required' }, { status: 400 });
    }

    let tier: Tier;
    if (FRIEND_PASSCODE && passcode === FRIEND_PASSCODE) {
      tier = 'friend';
    } else if (PUBLIC_PASSCODE && passcode === PUBLIC_PASSCODE) {
      tier = 'public';
    } else {
      return NextResponse.json({ error: 'invalid passcode' }, { status: 401 });
    }

    const config = TIER_CONFIG[tier];

    // Validate content
    if (!message?.trim() && !image) {
      return NextResponse.json({ error: 'message or image required' }, { status: 400 });
    }

    // Validate message length per tier
    if (message && message.length > config.maxMessageLength) {
      return NextResponse.json(
        { error: `message too long (max ${config.maxMessageLength} chars)` },
        { status: 400 }
      );
    }

    // Validate image size per tier
    if (image && image.size > config.maxImageSize) {
      const maxMB = config.maxImageSize / (1024 * 1024);
      return NextResponse.json(
        { error: `image must be under ${maxMB}MB` },
        { status: 400 }
      );
    }

    if (process.env.PRINT_DELIVERY_MODE === 'direct') {
      const createdAt = new Date().toISOString();
      let receipt;
      try {
        receipt = await buildReceiptXml({ name, message: message?.trim() || null, createdAt,
          imageBuffer: image ? Buffer.from(await image.arrayBuffer()) : undefined });
      } catch {
        return NextResponse.json({ error: 'could not read image; use a JPEG or PNG' }, { status: 400 });
      }
      await enqueueDirectPrint({ name, message: message?.trim() || null, tier,
        hasImage: Boolean(image), receipt, createdAt,
        sender: request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown',
        cooldown: config.cooldownSeconds });
      return NextResponse.json({ status: 'queued', tier, cooldownSeconds: config.cooldownSeconds, queue: 'direct' });
    }

    // Legacy Mac server mode remains available for rollback.
    const serverFormData = new FormData();
    serverFormData.append('name', name);
    if (message?.trim()) serverFormData.append('message', message.trim());
    if (image) serverFormData.append('image', image);
    serverFormData.append('tier', tier);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    let serverResponse: Response;
    try {
      serverResponse = await fetch(`${PRINT_SERVER_URL}/print`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${SERVER_AUTH_TOKEN}`,
        },
        body: serverFormData,
        signal: controller.signal,
      });
    } catch {
      // Print server unreachable — queue for the local print server to drain later.
      clearTimeout(timeout);
      return await fallbackToQueue(name, message, image, tier, config);
    } finally {
      clearTimeout(timeout);
    }

    // If the tunnel/server returned a gateway error (502, 503, 504),
    // treat it like unreachable and queue for later.
    if (serverResponse.status >= 502 && serverResponse.status <= 504) {
      return await fallbackToQueue(name, message, image, tier, config);
    }

    // Try to parse JSON — if response isn't JSON (e.g. Cloudflare HTML error), queue instead
    let data;
    try {
      data = await serverResponse.json();
    } catch {
      return await fallbackToQueue(name, message, image, tier, config);
    }

    // Pass through server response, adding tier info
    if (serverResponse.ok) {
      return NextResponse.json({
        ...data,
        tier,
        cooldownSeconds: config.cooldownSeconds,
      });
    }

    return NextResponse.json(data, { status: serverResponse.status });
  } catch (error) {
    if (error instanceof QueueError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json(
      { error: 'internal server error' },
      { status: 500 }
    );
  }
}
