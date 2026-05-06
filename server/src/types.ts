export type Tier = 'friend' | 'public';

export type JobStatus = 'pending' | 'printing' | 'printed' | 'failed';

export interface PrintJob {
  id: number;
  name: string;
  message: string | null;
  image_data: Buffer | null;
  tier: Tier;
  status: JobStatus;
  attempts: number;
  created_at: string;
  printed_at: string | null;
  error: string | null;
}

export interface PrintRequest {
  name: string;
  message?: string;
  tier: Tier;
  imageBuffer?: Buffer;
}

export interface HealthResponse {
  printer: 'online' | 'offline';
  queue: {
    pending: number;
    failed: number;
  };
  uptime: number;
}

export interface PrintResponse {
  status: 'printed' | 'queued';
  tier?: Tier;
  cooldownSeconds?: number;
  warning?: string;
}

export const RATE_LIMITS: Record<Tier, { cooldownSeconds: number; maxMessageLength: number; maxImageSize: number }> = {
  friend: { cooldownSeconds: 3, maxMessageLength: 1500, maxImageSize: 4 * 1024 * 1024 },
  public: { cooldownSeconds: 10, maxMessageLength: 500, maxImageSize: 3 * 1024 * 1024 },
};

export const MAX_QUEUE_DEPTH = 100;
export const MAX_NAME_LENGTH = 50;
export const PRINT_WIDTH_DOTS = 576;
export const CHARS_PER_LINE = 48;
export const MAX_RETRY_ATTEMPTS = 3;
