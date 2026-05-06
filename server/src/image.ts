import sharp from 'sharp';
import { PRINT_WIDTH_DOTS } from './types.js';
import { buildRasterImageCommand } from './formatter.js';

const MAX_HEIGHT = 1200;

/**
 * Floyd-Steinberg dithering on grayscale pixel data.
 * Returns a Uint8Array where 0 = black, 255 = white.
 */
function floydSteinbergDither(
  grayscalePixels: Uint8Array,
  width: number,
  height: number,
  threshold: number = 128
): Uint8Array {
  const pixels = new Float32Array(grayscalePixels);
  const output = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const oldPixel = pixels[i];
      const newPixel = oldPixel < threshold ? 0 : 255;
      output[i] = newPixel;
      const error = oldPixel - newPixel;

      if (x + 1 < width)                    pixels[i + 1]         += error * 7 / 16;
      if (x > 0 && y + 1 < height)          pixels[i + width - 1] += error * 3 / 16;
      if (y + 1 < height)                    pixels[i + width]     += error * 5 / 16;
      if (x + 1 < width && y + 1 < height)  pixels[i + width + 1] += error * 1 / 16;
    }
  }

  return output;
}

/**
 * Process an uploaded image into a dithered ESC/POS raster bitmap command.
 *
 * Pipeline:
 * 1. Auto-rotate from EXIF
 * 2. Resize to 576px wide, maintaining aspect ratio
 * 3. Crop from bottom if taller than 1200px (preserves top/faces)
 * 4. Convert to grayscale
 * 5. Floyd-Steinberg dither to 1-bit
 * 6. Convert to ESC/POS raster bitmap
 */
export async function processImage(imageBuffer: Buffer): Promise<Buffer> {
  // Step 1-4: Resize, rotate, grayscale
  let pipeline = sharp(imageBuffer)
    .rotate() // Auto-rotate from EXIF
    .resize(PRINT_WIDTH_DOTS, undefined, {
      fit: 'inside',
      withoutEnlargement: false,
    })
    .grayscale();

  // Get dimensions after initial resize
  const metadata = await sharp(imageBuffer).rotate().metadata();
  const aspectRatio = (metadata.height ?? 1) / (metadata.width ?? 1);
  const resizedHeight = Math.round(PRINT_WIDTH_DOTS * aspectRatio);

  // Crop from bottom if too tall (keep top of image)
  if (resizedHeight > MAX_HEIGHT) {
    pipeline = pipeline.extract({
      left: 0,
      top: 0,
      width: PRINT_WIDTH_DOTS,
      height: MAX_HEIGHT,
    });
  }

  const { data, info } = await pipeline
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const grayscalePixels = new Uint8Array(data);

  // Step 5: Floyd-Steinberg dither
  const dithered = floydSteinbergDither(grayscalePixels, width, height);

  // Step 6: Convert to ESC/POS raster bitmap command
  return buildRasterImageCommand(dithered, width, height);
}
