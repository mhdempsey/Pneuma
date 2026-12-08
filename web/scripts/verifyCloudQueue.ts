// Run with a privately pulled production env file. All writes use a disposable namespace.
import assert from 'node:assert/strict';
import { del, list } from '@vercel/blob';
import { acknowledgeDirectPrint, cloudArchive, enqueueDirectPrint, nextDirectPrint } from '../src/lib/directPrintQueue';

async function main() {
  process.env.VERCEL_ENV = `integration-${Date.now()}`;
  const prefix = `pneuma-direct/${process.env.VERCEL_ENV}/`;
  try {
    const enqueues = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => enqueueDirectPrint({
      name: 'storage test', message: `test ${i}`, tier: 'friend', hasImage: false,
      receipt: '<epos-print/>', createdAt: new Date().toISOString(),
    })));
    const ids = enqueues.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    assert.equal((await cloudArchive()).total, 5);
    const attempts = await Promise.allSettled([nextDirectPrint(), nextDirectPrint(), nextDirectPrint()]);
    const claims = attempts.map((result) => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    const claimed = claims.filter((claim) => claim !== null);
    assert.equal(claimed.length, 1);
    assert.ok(ids.includes(claimed[0]!.id));
    await acknowledgeDirectPrint([{ id: claimed[0]!.id, success: true, code: '' }]);
    assert.equal((await cloudArchive()).jobs.filter((job) => job.status === 'printed').length, 1);
    console.log('Cloud storage verified: concurrent enqueues, exclusive claim, durable confirmation.');
  } finally {
    const token = process.env.PRINTER_BLOB_READ_WRITE_TOKEN || process.env.BLOB_READ_WRITE_TOKEN;
    const page = await list({ prefix, token });
    if (page.blobs.length) await del(page.blobs.map((blob) => blob.pathname), { token });
    console.log('Disposable test queue removed.');
  }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
