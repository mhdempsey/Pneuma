// Usage: node --env-file=<private env file> --import tsx scripts/migratePrinterQueue.ts <private SQLite snapshot JSON>
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { del, get, list } from '@vercel/blob';
import { cloudArchive, enqueueDirectPrint, importCloudHistory, type CloudJob } from '../src/lib/directPrintQueue';
import { buildReceiptXml } from '../src/lib/printerProtocol';
import type { QueuedPrintJob } from '../src/lib/printQueue';

async function main() {
  if (process.env.VERCEL_ENV !== 'production') throw new Error('Migration requires the production environment');
  if (process.argv[2]) {
    const rows = JSON.parse(await readFile(process.argv[2], 'utf8')) as (Omit<CloudJob, 'receiptPath' | 'id' | 'has_image'> & { id: number; image_data: string | null })[];
    if (rows.some((row) => ['pending', 'printing'].includes(row.status))) throw new Error('Local jobs must finish before cutover');
    await importCloudHistory(rows.map(({ image_data, ...row }) => ({ ...row,
      id: `mac-${row.id}`, has_image: Boolean(image_data) })));
    console.log(`Preserved ${rows.length} local archive records.`);
  }
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  let cursor: string | undefined;
  let count = 0;
  do {
    const page = await list({ prefix: 'print-queue/', cursor, token });
    for (const blob of page.blobs.sort((a, b) => a.pathname.localeCompare(b.pathname))) {
      const result = await get(blob.pathname, { token, access: 'public', useCache: false });
      if (!result || result.statusCode !== 200 || !result.stream) throw new Error('Legacy job unavailable');
      const old = JSON.parse(await new Response(result.stream).text()) as QueuedPrintJob;
      const id = createHash('sha256').update(blob.pathname).digest('hex').slice(0, 24);
      const receipt = await buildReceiptXml({ ...old, imageBuffer: old.imageBase64 ? Buffer.from(old.imageBase64, 'base64') : undefined });
      await enqueueDirectPrint({ ...old, id, receipt, hasImage: Boolean(old.imageBase64) });
      // Remove from the legacy queue only after its durable, deduplicated replacement exists.
      await del(blob.pathname, { token });
      count++;
    }
    cursor = page.cursor;
  } while (cursor);
  console.log(`Migrated ${count} cloud queue jobs. Archive now contains ${(await cloudArchive()).total} records.`);
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
