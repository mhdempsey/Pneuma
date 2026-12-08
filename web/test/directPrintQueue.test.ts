import assert from 'node:assert/strict';
import test from 'node:test';
import { addJob, claimJob, recordResult, type CloudJob, type QueueState } from '../src/lib/directPrintQueue';

const job = (id: string): CloudJob => ({ id, name: 'test', message: 'hello', tier: 'public', has_image: false,
  created_at: '2026-10-11 14:00:00', printed_at: null, status: 'pending', attempts: 0, error: null, receiptPath: `jobs/${id}.xml` });
const queue = (): QueueState => ({ jobs: [], cooldowns: {} });

test('jobs stay queued until a printer claims them and confirms printing', () => {
  const state = queue();
  addJob(state, job('first'), 'sender', 10, 1000);
  addJob(state, job('second'), null, 0, 1000);
  assert.equal(claimJob(state, 2000)?.id, 'first');
  assert.equal(claimJob(state, 3000), null);
  recordResult(state, { id: 'first', success: true, code: '' }, 4000);
  assert.equal(state.jobs[0].status, 'printed');
  assert.equal(claimJob(state, 5000)?.id, 'second');
  recordResult(state, { id: 'first', success: false, code: 'error' }, 6000);
  assert.equal(state.jobs[0].status, 'printed');
});

test('cooldowns and queue capacity are enforced without losing existing jobs', () => {
  const state = queue();
  addJob(state, job('first'), 'sender', 10, 1000);
  assert.throws(() => addJob(state, job('blocked'), 'sender', 10, 2000), /please wait/);
  assert.equal(state.jobs.length, 1);
  for (let i = 1; i < 100; i++) addJob(state, job(`job${i}`), null, 0, 2000);
  assert.throws(() => addJob(state, job('overflow'), null, 0, 2000), /queue is full/);
  assert.equal(state.jobs.length, 100);
});

test('lost confirmations are retained as uncertain and are never automatically reprinted', () => {
  const state = queue();
  addJob(state, job('uncertain'), null, 0, 1000);
  addJob(state, job('next'), null, 0, 1000);
  claimJob(state, 2000);
  assert.equal(claimJob(state, 122_001)?.id, 'next');
  assert.equal(state.jobs[0].status, 'failed');
  assert.match(state.jobs[0].error!, /may have printed/);
  recordResult(state, { id: 'uncertain', success: true, code: '' }, 123_000);
  assert.equal(state.jobs[0].status, 'printed');
});

test('paper and cover errors wait for recovery; unknown failures stay in the archive', () => {
  const state = queue();
  addJob(state, job('first'), null, 0, 1000);
  claimJob(state, 2000);
  recordResult(state, { id: 'first', success: false, code: 'EPTR_REC_EMPTY' }, 3000);
  assert.equal(claimJob(state, 4000), null);
  assert.equal(claimJob(state, 33_000)?.id, 'first');
  recordResult(state, { id: 'first', success: false, code: 'EPTR_CUTTER' }, 34_000);
  assert.equal(state.jobs[0].status, 'failed');
  assert.equal(claimJob(state, 100_000), null);
});

test('reimporting a legacy job does not duplicate it', () => {
  const state = queue();
  addJob(state, job('legacy'), null, 0, 1000);
  addJob(state, job('legacy'), null, 0, 2000);
  assert.equal(state.jobs.length, 1);
});
