import { NextRequest, NextResponse } from 'next/server';
import { Redis } from '@upstash/redis';

const PRINT_SERVER_URL = (process.env.PRINT_SERVER_URL || '').trim();
const FRIEND_PASSCODE = (process.env.FRIEND_PASSCODE || '').trim();
const PUBLIC_PASSCODE = (process.env.PUBLIC_PASSCODE || '').trim();
const SERVER_AUTH_TOKEN = (process.env.SERVER_AUTH_TOKEN || '').trim();

const TIER_CONFIG = {
  friend: { cooldownSeconds: 3, maxMessageLength: 1500, maxImageSize: 4 * 1024 * 1024 },
  public: { cooldownSeconds: 10, maxMessageLength: 500, maxImageSize: 3 * 1024 * 1024 },
} as const;

type Tier = keyof typeof TIER_CONFIG;

async function enqueueToRedis(job: {
  name: string;
  message: string | null;
  imageBase64: string | null;
  tier: Tier;
  createdAt: string;
}): Promise<boolean> {
  const url = (process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return false;

  try {
    const redis = new Redis({ url, token });
    await redis.lpush('pneuma:print-queue', JSON.stringify(job));
    return true;
  } catch (err) {
    console.error('[redis] Enqueue failed:', err);
    return false;
  }
}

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

  const queued = await enqueueToRedis({
    name,
    message: message?.trim() || null,
    imageBase64,
    tier,
    createdAt: new Date().toISOString(),
  });

  if (queued) {
    return NextResponse.json({
      status: 'queued',
      tier,
      cooldownSeconds: config.cooldownSeconds,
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

    const name = (formData.get('name') as string || 'anon').slice(0, 50);
    const message = formData.get('message') as string | null;
    const passcode = formData.get('passcode') as string | null;
    const image = formData.get('image') as File | null;

    // Validate passcode
    if (!passcode) {
      return NextResponse.json({ error: 'passcode required' }, { status: 400 });
    }

    let tier: Tier;
    if (passcode === FRIEND_PASSCODE) {
      tier = 'friend';
    } else if (passcode === PUBLIC_PASSCODE) {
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

    // Forward to print server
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
      // Print server unreachable — queue to Redis
      clearTimeout(timeout);
      return await fallbackToQueue(name, message, image, tier, config);
    } finally {
      clearTimeout(timeout);
    }

    // If the tunnel/server returned a gateway error (502, 503, 504),
    // treat it like unreachable and queue to Redis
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
  } catch {
    return NextResponse.json(
      { error: 'internal server error' },
      { status: 500 }
    );
  }
}
