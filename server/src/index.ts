import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import { PrinterConnection } from './printer.js';
import { PrintQueue } from './queue.js';
import { formatReceipt } from './formatter.js';
import { processImage } from './image.js';
import {
  RATE_LIMITS,
  MAX_QUEUE_DEPTH,
  MAX_NAME_LENGTH,
  MAX_RETRY_ATTEMPTS,
  type Tier,
  type PrintResponse,
} from './types.js';

// --- Configuration ---
const PORT = parseInt(process.env.PORT || '3141', 10);
const SERVER_AUTH_TOKEN = process.env.SERVER_AUTH_TOKEN || '';
const DB_PATH = process.env.DB_PATH;
const PRINTER_TYPE = (process.env.PRINTER_TYPE || 'usb') as 'usb' | 'network';
const PRINTER_IP = process.env.PRINTER_IP;
const QUEUE_POLL_INTERVAL = parseInt(process.env.QUEUE_POLL_INTERVAL || '30', 10) * 1000;
const REMOTE_QUEUE_URL = process.env.REMOTE_QUEUE_URL; // e.g. https://pneuma.yourdomain.com/api/queue

if (!SERVER_AUTH_TOKEN) {
  console.error('[server] SERVER_AUTH_TOKEN is required. Set it in .env');
  process.exit(1);
}

// --- Initialize components ---
const printer = new PrinterConnection(PRINTER_TYPE, PRINTER_IP);
const queue = new PrintQueue(DB_PATH);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// --- Rate limiting ---
const rateLimitMap = new Map<string, number>(); // IP -> last successful submission timestamp
const failedAttempts = new Map<string, { count: number; firstAttempt: number }>(); // IP -> brute force tracking

function checkRateLimit(ip: string, tier: Tier): number | null {
  const now = Date.now();
  const last = rateLimitMap.get(ip);
  const cooldown = RATE_LIMITS[tier].cooldownSeconds * 1000;

  if (last && now - last < cooldown) {
    const retryAfter = Math.ceil((cooldown - (now - last)) / 1000);
    return retryAfter;
  }
  return null;
}

function recordSubmission(ip: string): void {
  rateLimitMap.set(ip, Date.now());
}

function checkBruteForce(ip: string): boolean {
  const now = Date.now();
  const entry = failedAttempts.get(ip);
  if (!entry) return false;

  // Reset after 15 minutes
  if (now - entry.firstAttempt > 15 * 60 * 1000) {
    failedAttempts.delete(ip);
    return false;
  }

  return entry.count >= 5;
}

function recordFailedAttempt(ip: string): void {
  const now = Date.now();
  const entry = failedAttempts.get(ip);

  if (!entry || now - entry.firstAttempt > 15 * 60 * 1000) {
    failedAttempts.set(ip, { count: 1, firstAttempt: now });
  } else {
    entry.count++;
  }
}

// Clean up rate limit maps every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, timestamp] of rateLimitMap) {
    if (now - timestamp > 60_000) rateLimitMap.delete(ip);
  }
  for (const [ip, entry] of failedAttempts) {
    if (now - entry.firstAttempt > 15 * 60 * 1000) failedAttempts.delete(ip);
  }
}, 5 * 60 * 1000);

// --- Print worker ---
let workerRunning = false;

async function processQueue(): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;

  try {
    // Try to connect to the printer
    const connected = await printer.connect();
    if (!connected) {
      return;
    }

    // Process jobs one at a time
    let job = queue.dequeueNext();
    while (job) {
      try {
        const receiptBuffer = formatReceipt({
          name: job.name,
          message: job.message,
          imageData: job.image_data,
          timestamp: new Date(job.created_at + 'Z'),
        });

        await printer.write(receiptBuffer);
        queue.markPrinted(job.id);
        console.log(`[worker] Printed job #${job.id} from ${job.name}`);
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        queue.markFailed(job.id, errorMsg, MAX_RETRY_ATTEMPTS);
        console.error(`[worker] Failed to print job #${job.id}:`, errorMsg);

        // If printer disconnected, stop processing
        if (!printer.isConnected()) {
          break;
        }
      }

      // 2-second delay between prints to avoid overwhelming the printer
      await new Promise(resolve => setTimeout(resolve, 2000));
      job = queue.dequeueNext();
    }
  } finally {
    workerRunning = false;
  }
}

// Poll for pending jobs
setInterval(() => {
  processQueue().catch(err => console.error('[worker] Queue processing error:', err));
}, QUEUE_POLL_INTERVAL);

// Cleanup old printed jobs every hour
setInterval(() => {
  const deleted = queue.cleanupOldJobs();
  if (deleted > 0) {
    console.log(`[cleanup] Deleted ${deleted} old printed job(s)`);
  }
}, 60 * 60 * 1000);

// --- Remote queue drain ---
async function drainRemoteQueue(): Promise<void> {
  if (!REMOTE_QUEUE_URL) return;

  try {
    const res = await fetch(REMOTE_QUEUE_URL, {
      headers: { Authorization: `Bearer ${SERVER_AUTH_TOKEN}` },
    });

    if (!res.ok) {
      // Upstream error bodies can contain account details or submitted messages.
      console.error(`[remote-queue] Fetch failed: HTTP ${res.status}`);
      return;
    }

    const data = await res.json() as { jobs: string[] };
    if (!data.jobs || data.jobs.length === 0) return;

    console.log(`[remote-queue] Found ${data.jobs.length} queued job(s) from Vercel`);

    for (const raw of data.jobs) {
      try {
        const job = typeof raw === 'string' ? JSON.parse(raw) : raw;

        // Convert base64 image back to Buffer if present
        let imageData: Buffer | null = null;
        if (job.imageBase64) {
          const imageBuffer = Buffer.from(job.imageBase64, 'base64');
          imageData = await processImage(imageBuffer);
        }

        // Insert into local queue
        const jobId = queue.insert({
          name: job.name || 'anon',
          message: job.message || null,
          imageData,
          tier: job.tier || 'public',
        });

        console.log(`[remote-queue] Imported job #${jobId} from ${job.name}`);
      } catch (err) {
        console.error('[remote-queue] Failed to import job:', err);
      }
    }

    // Trigger printing
    processQueue().catch(err => console.error('[worker] Remote queue process error:', err));
  } catch (err) {
    // Vercel unreachable is fine — we'll try again next cycle
    console.error('[remote-queue] Could not reach Vercel:', (err as Error).message);
  }
}

// --- Express app ---
const app = express();

// Reject browser-origin requests (CORS)
app.use((_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');

  if (_req.method === 'OPTIONS') {
    res.status(403).end();
    return;
  }
  next();
});

// Health endpoint — no auth
app.get('/health', (_req, res) => {
  const counts = queue.getCounts();
  res.json({
    printer: printer.isConnected() ? 'online' : 'offline',
    queue: counts,
    uptime: Math.floor(process.uptime()),
  });
});

// Archive endpoint — requires auth
app.get('/archive', (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || authHeader !== `Bearer ${SERVER_AUTH_TOKEN}`) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const limit = parseInt(req.query.limit as string) || 200;
  const jobs = queue.getArchive(Math.min(limit, 500));
  res.json({ jobs, total: jobs.length });
});

// Print endpoint
app.post('/print', upload.single('image'), async (req, res) => {
  try {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';

    // Auth check
    const authHeader = req.headers.authorization;
    if (!authHeader || authHeader !== `Bearer ${SERVER_AUTH_TOKEN}`) {
      // Track brute force attempts for requests without valid auth
      recordFailedAttempt(ip);
      res.status(401).json({ error: 'unauthorized' });
      return;
    }

    // Brute force check
    if (checkBruteForce(ip)) {
      res.status(429).json({ error: 'too many failed attempts', retryAfter: 900 });
      return;
    }

    // Parse fields
    const name = (req.body.name as string || 'anon').slice(0, MAX_NAME_LENGTH);
    const message = req.body.message as string | undefined;
    const tier = req.body.tier as Tier;
    const imageFile = req.file;

    // Validate tier
    if (tier !== 'friend' && tier !== 'public') {
      res.status(400).json({ error: 'invalid tier' });
      return;
    }

    // Validate content
    if (!message?.trim() && !imageFile) {
      res.status(400).json({ error: 'message or image required' });
      return;
    }

    // Validate message length per tier
    if (message && message.length > RATE_LIMITS[tier].maxMessageLength) {
      res.status(400).json({
        error: `message too long (max ${RATE_LIMITS[tier].maxMessageLength} chars for ${tier} tier)`,
      });
      return;
    }

    // Validate image size per tier
    if (imageFile && imageFile.size > RATE_LIMITS[tier].maxImageSize) {
      const maxMB = RATE_LIMITS[tier].maxImageSize / (1024 * 1024);
      res.status(400).json({ error: `image too large (max ${maxMB}MB for ${tier} tier)` });
      return;
    }

    // Rate limit check
    const retryAfter = checkRateLimit(ip, tier);
    if (retryAfter !== null) {
      res.status(429).json({ error: 'rate limited', retryAfter });
      return;
    }

    // Queue depth check
    if (queue.isQueueFull(MAX_QUEUE_DEPTH)) {
      res.status(503).json({ error: 'queue full — too many notes waiting' });
      return;
    }

    // Process image if present
    let imageData: Buffer | null = null;
    let imageWarning: string | undefined;
    if (imageFile) {
      try {
        imageData = await processImage(imageFile.buffer);
      } catch (err) {
        console.error('[image] Processing failed:', err);
        imageWarning = 'image could not be processed';
      }
    }

    // Insert into queue
    const jobId = queue.insert({
      name,
      message: message?.trim() || null,
      imageData,
      tier,
    });

    recordSubmission(ip);

    // Try to print immediately (notify the worker)
    processQueue().catch(err => console.error('[worker] Immediate process error:', err));

    // Check if the job was printed immediately (give the worker a moment)
    await new Promise(resolve => setTimeout(resolve, 500));

    const response: PrintResponse = {
      status: printer.isConnected() ? 'printed' : 'queued',
      tier,
      cooldownSeconds: RATE_LIMITS[tier].cooldownSeconds,
    };

    if (imageWarning) {
      response.warning = imageWarning;
    }

    console.log(`[server] Job #${jobId} from ${name}: ${response.status}`);
    res.json(response);
  } catch (err) {
    console.error('[server] Unexpected error:', err);
    res.status(500).json({ error: 'internal server error' });
  }
});

// --- Start server ---
app.listen(PORT, '0.0.0.0', async () => {
  console.log(`[server] Noteprinter server running on http://0.0.0.0:${PORT}`);
  console.log(`[server] Printer type: ${PRINTER_TYPE}`);

  // Try initial connection
  const connected = await printer.connect();
  console.log(`[server] Printer: ${connected ? 'online' : 'offline (messages will be queued)'}`);

  const counts = queue.getCounts();
  if (counts.pending > 0) {
    console.log(`[server] ${counts.pending} pending job(s) in queue — processing...`);
    processQueue().catch(err => console.error('[worker] Startup process error:', err));
  }

  // Drain any messages that were queued in Vercel while server was offline
  drainRemoteQueue().catch(err => console.error('[remote-queue] Startup drain error:', err));
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('[server] Shutting down...');
  printer.close();
  queue.close();
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[server] Shutting down...');
  printer.close();
  queue.close();
  process.exit(0);
});
