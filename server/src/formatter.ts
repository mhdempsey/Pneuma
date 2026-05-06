import { CHARS_PER_LINE } from './types.js';

// ESC/POS command constants
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CMD = {
  INIT: Buffer.from([ESC, 0x40]),
  ALIGN_LEFT: Buffer.from([ESC, 0x61, 0x00]),
  ALIGN_CENTER: Buffer.from([ESC, 0x61, 0x01]),
  BOLD_ON: Buffer.from([ESC, 0x45, 0x01]),
  BOLD_OFF: Buffer.from([ESC, 0x45, 0x00]),
  SIZE_NORMAL: Buffer.from([GS, 0x21, 0x00]),
  NEWLINE: Buffer.from([LF]),
  CUT: Buffer.from([GS, 0x56, 0x41, 0x00]),
};

/** Normalize Unicode to safe ASCII for the printer (Code Page 437). */
export function sanitizeText(input: string): string {
  let text = input;

  // Normalize line endings (CRLF → LF, CR → LF)
  text = text.replace(/\r\n/g, '\n');
  text = text.replace(/\r/g, '\n');

  // Replace smart quotes with ASCII quotes
  text = text.replace(/[\u2018\u2019\u201A]/g, "'");
  text = text.replace(/[\u201C\u201D\u201E]/g, '"');

  // Replace em/en dashes with hyphens
  text = text.replace(/[\u2013\u2014]/g, '-');

  // Replace ellipsis with three dots
  text = text.replace(/\u2026/g, '...');

  // Replace non-breaking space
  text = text.replace(/\u00A0/g, ' ');

  // Strip any remaining non-printable/non-ASCII characters
  // Keep only printable ASCII (0x20-0x7E) and newlines
  let result = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || (code >= 0x20 && code <= 0x7e)) {
      result += text[i];
    }
  }

  // Collapse runs of 3+ newlines down to 2 (one blank line max)
  result = result.replace(/\n{3,}/g, '\n\n');

  // Collapse multiple spaces into one
  result = result.replace(/ {2,}/g, ' ');

  // Trim trailing spaces from each line
  result = result.split('\n').map(line => line.trimEnd()).join('\n');

  return result.trim();
}

/** Word-wrap text to fit within the printer's character width. */
export function wordWrap(text: string, maxWidth: number = CHARS_PER_LINE): string {
  const lines: string[] = [];

  for (const paragraph of text.split('\n')) {
    if (paragraph.length === 0) {
      lines.push('');
      continue;
    }

    const words = paragraph.split(' ');
    let currentLine = '';

    for (const word of words) {
      if (currentLine.length === 0) {
        currentLine = word;
      } else if (currentLine.length + 1 + word.length <= maxWidth) {
        currentLine += ' ' + word;
      } else {
        lines.push(currentLine);
        currentLine = word;
      }

      // Handle words longer than maxWidth
      while (currentLine.length > maxWidth) {
        lines.push(currentLine.slice(0, maxWidth));
        currentLine = currentLine.slice(maxWidth);
      }
    }

    if (currentLine.length > 0) {
      lines.push(currentLine);
    }
  }

  return lines.join('\n');
}

/** Encode a string as a buffer for the printer. */
function textBuffer(text: string): Buffer {
  return Buffer.from(text, 'ascii');
}

/** Create N newlines. */
function newlines(n: number): Buffer {
  return Buffer.alloc(n, LF);
}

/** Format a date for the receipt header. */
function formatDate(date: Date): string {
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

/**
 * Build a raster image command (GS v 0) from 1-bit pixel data.
 * @param pixels - 1-bit pixel data (0 = white, 1 = black) as Uint8Array, one byte per pixel
 * @param width - image width in pixels (must be multiple of 8)
 * @param height - image height in pixels
 */
export function buildRasterImageCommand(pixels: Uint8Array, width: number, height: number): Buffer {
  const bytesPerRow = Math.ceil(width / 8);
  const bitmapData = Buffer.alloc(bytesPerRow * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixelIndex = y * width + x;
      const isBlack = pixels[pixelIndex] === 0; // 0 in dithered output = black
      if (isBlack) {
        const byteIndex = y * bytesPerRow + Math.floor(x / 8);
        const bitIndex = 7 - (x % 8); // MSB first
        bitmapData[byteIndex] |= (1 << bitIndex);
      }
    }
  }

  // GS v 0 command: 1D 76 30 00 xL xH yL yH [data]
  const xL = bytesPerRow & 0xff;
  const xH = (bytesPerRow >> 8) & 0xff;
  const yL = height & 0xff;
  const yH = (height >> 8) & 0xff;

  const header = Buffer.from([GS, 0x76, 0x30, 0x00, xL, xH, yL, yH]);
  return Buffer.concat([header, bitmapData]);
}

/**
 * Compose a complete ESC/POS receipt buffer.
 */
export function formatReceipt(options: {
  name: string;
  message: string | null;
  imageData?: Buffer | null;
  timestamp?: Date;
}): Buffer {
  const { name, message, imageData, timestamp = new Date() } = options;

  const safeName = sanitizeText(name || 'anon');
  const dateStr = formatDate(timestamp);

  const parts: Buffer[] = [];

  // Initialize printer
  parts.push(CMD.INIT);

  // 1 blank line
  parts.push(CMD.NEWLINE);

  // Date — bold, left-aligned
  parts.push(CMD.ALIGN_LEFT);
  parts.push(CMD.BOLD_ON);
  parts.push(textBuffer(dateStr));
  parts.push(CMD.NEWLINE);

  // From line — bold, left-aligned
  parts.push(textBuffer(`from: ${safeName}`));
  parts.push(CMD.BOLD_OFF);
  parts.push(newlines(2));

  // Message — normal text, word-wrapped
  if (message && message.trim().length > 0) {
    parts.push(CMD.ALIGN_LEFT);
    const safeMessage = sanitizeText(message);
    const wrapped = wordWrap(safeMessage);
    parts.push(textBuffer(wrapped));
    parts.push(newlines(2));
  }

  // Image — dithered bitmap (already formatted as ESC/POS raster command)
  if (imageData) {
    parts.push(imageData);
    parts.push(CMD.NEWLINE);
  }

  // Separator
  parts.push(CMD.ALIGN_CENTER);
  parts.push(textBuffer('· · ·'));
  parts.push(CMD.NEWLINE);

  // Footer
  parts.push(CMD.SIZE_NORMAL);
  parts.push(textBuffer('pneuma'));
  parts.push(newlines(4));

  // Cut
  parts.push(CMD.CUT);

  return Buffer.concat(parts);
}
