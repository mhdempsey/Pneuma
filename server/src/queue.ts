import Database from 'better-sqlite3';
import path from 'path';
import os from 'os';
import fs from 'fs';
import type { PrintJob, JobStatus, Tier } from './types.js';

export class PrintQueue {
  private db: Database.Database;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath
      ? dbPath.replace(/^~/, os.homedir())
      : path.join(os.homedir(), '.noteprinter', 'queue.db');

    // Ensure directory exists
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new Database(resolvedPath);

    // Enable WAL mode for crash resilience
    this.db.pragma('journal_mode = WAL');

    this.createSchema();
    this.recoverStuckJobs();
  }

  private createSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS print_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL DEFAULT 'anon',
        message TEXT,
        image_data BLOB,
        tier TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        printed_at TEXT,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_status ON print_queue(status);
      CREATE INDEX IF NOT EXISTS idx_created ON print_queue(created_at);
    `);
  }

  /** On startup, reset any 'printing' jobs back to 'pending' (crash recovery). */
  private recoverStuckJobs(): void {
    const result = this.db.prepare(
      `UPDATE print_queue SET status = 'pending' WHERE status = 'printing'`
    ).run();

    if (result.changes > 0) {
      console.log(`[queue] Recovered ${result.changes} stuck job(s) from 'printing' to 'pending'`);
    }
  }

  /** Insert a new print job. Returns the job ID. */
  insert(job: { name: string; message: string | null; imageData: Buffer | null; tier: Tier }): number {
    const stmt = this.db.prepare(`
      INSERT INTO print_queue (name, message, image_data, tier)
      VALUES (?, ?, ?, ?)
    `);
    const result = stmt.run(job.name, job.message, job.imageData, job.tier);
    return Number(result.lastInsertRowid);
  }

  /**
   * Atomically dequeue the next pending job.
   * Sets status to 'printing' and returns the job, or null if queue is empty.
   */
  dequeueNext(): PrintJob | null {
    // Use a transaction with UPDATE ... RETURNING for atomicity
    const dequeue = this.db.transaction(() => {
      const row = this.db.prepare(
        `SELECT id FROM print_queue WHERE status = 'pending' ORDER BY created_at ASC LIMIT 1`
      ).get() as { id: number } | undefined;

      if (!row) return null;

      this.db.prepare(
        `UPDATE print_queue SET status = 'printing' WHERE id = ?`
      ).run(row.id);

      return this.db.prepare(
        `SELECT * FROM print_queue WHERE id = ?`
      ).get(row.id) as PrintJob;
    });

    return dequeue();
  }

  /** Mark a job as printed. */
  markPrinted(id: number): void {
    this.db.prepare(
      `UPDATE print_queue SET status = 'printed', printed_at = datetime('now') WHERE id = ?`
    ).run(id);
  }

  /** Mark a job as failed, incrementing attempts. If max attempts reached, set status to 'failed'. */
  markFailed(id: number, error: string, maxAttempts: number = 3): void {
    const job = this.db.prepare(`SELECT attempts FROM print_queue WHERE id = ?`).get(id) as { attempts: number } | undefined;
    if (!job) return;

    const newAttempts = job.attempts + 1;
    const newStatus: JobStatus = newAttempts >= maxAttempts ? 'failed' : 'pending';

    this.db.prepare(
      `UPDATE print_queue SET status = ?, attempts = ?, error = ? WHERE id = ?`
    ).run(newStatus, newAttempts, error, id);
  }

  /** Get counts of pending and failed jobs. */
  getCounts(): { pending: number; failed: number } {
    const pending = (this.db.prepare(
      `SELECT COUNT(*) as count FROM print_queue WHERE status = 'pending'`
    ).get() as { count: number }).count;

    const failed = (this.db.prepare(
      `SELECT COUNT(*) as count FROM print_queue WHERE status = 'failed'`
    ).get() as { count: number }).count;

    return { pending, failed };
  }

  /** Check if queue depth exceeds the maximum. */
  isQueueFull(maxDepth: number): boolean {
    const { pending } = this.getCounts();
    return pending >= maxDepth;
  }

  /** Delete printed jobs older than 30 days. */
  cleanupOldJobs(): number {
    const result = this.db.prepare(
      `DELETE FROM print_queue WHERE status = 'printed' AND printed_at < datetime('now', '-30 days')`
    ).run();
    return result.changes;
  }

  /** Get all jobs, newest first. Excludes image blob data for performance. */
  getArchive(limit: number = 200): Omit<PrintJob, 'image_data'>[] {
    return this.db.prepare(
      `SELECT id, name, message, tier, status, attempts, created_at, printed_at, error,
              CASE WHEN image_data IS NOT NULL THEN 1 ELSE 0 END as has_image
       FROM print_queue
       ORDER BY created_at DESC
       LIMIT ?`
    ).all(limit) as Omit<PrintJob, 'image_data'>[];
  }

  close(): void {
    this.db.close();
  }
}
