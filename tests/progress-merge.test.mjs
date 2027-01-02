import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, mergeProgress, normaliseProgress } from '../js/core/progress-merge.js';

const withWork = (extra = {}) => ({
  ...fresh(),
  visited: { dns: 1000, lab0: 1100 },
  flags: { tutorial: 1 },
  ach: { first: 1200 },
  stats: { subnetOk: 7, quizBest: 90, quizRuns: 4, xp: 400 },
  notes: { learningEvents: [{ id: 'e1', timestamp: 1 }] },
  ...extra,
});

test('without a reset the merge still unions progress from both sides', () => {
  const merged = mergeProgress(withWork(), withWork({ visited: { tcp: 5 } }), 10, 5);
  assert.deepEqual(Object.keys(merged.visited).sort(), ['dns', 'lab0', 'tcp']);
  assert.equal(merged.stats.xp, 400);
});

test('a reset is not undone by merging with the older cloud copy', () => {
  const reset = { ...fresh(), theme: 'dark', resetAt: 5000 };
  const merged = mergeProgress(reset, withWork(), 5000, 3000);
  assert.deepEqual(merged.visited, {});
  assert.deepEqual(merged.ach, {});
  assert.deepEqual(merged.flags, {});
  assert.equal(merged.stats.xp, undefined);
  assert.equal(merged.stats.quizBest, 0);
  assert.deepEqual(merged.notes.learningEvents, []);
  assert.equal(merged.resetAt, 5000);
  assert.equal(merged.theme, 'dark');
});

test('a device that has not seen the reset cannot restore old data', () => {
  const cloudAfterReset = { ...fresh(), resetAt: 5000 };
  const staleDevice = withWork();
  // Either argument order / timestamp ordering must give the same outcome.
  for (const [a, b, ta, tb] of [[staleDevice, cloudAfterReset, 9999, 5000], [cloudAfterReset, staleDevice, 5000, 9999]]) {
    const merged = mergeProgress(a, b, ta, tb);
    assert.deepEqual(merged.visited, {});
    assert.equal(merged.resetAt, 5000);
  }
});

test('progress made after the reset still merges normally', () => {
  const afterReset = { ...fresh(), resetAt: 5000, visited: { dns: 6000 }, stats: { ...fresh().stats, xp: 20 } };
  const otherDevice = { ...afterReset, visited: { tcp: 6500 }, stats: { ...fresh().stats, xp: 35 } };
  const merged = mergeProgress(afterReset, otherDevice, 7000, 7100);
  assert.deepEqual(Object.keys(merged.visited).sort(), ['dns', 'tcp']);
  assert.equal(merged.stats.xp, 35);
});

test('a later reset beats an earlier one', () => {
  const merged = mergeProgress({ ...fresh(), resetAt: 9000 }, withWork({ resetAt: 5000 }), 9000, 6000);
  assert.deepEqual(merged.visited, {});
  assert.equal(merged.resetAt, 9000);
});

test('a guest snapshot made after the reset is kept when respectReset is false', () => {
  const account = { ...fresh(), resetAt: 5000 };
  const guest = withWork();
  const merged = mergeProgress(guest, account, 8000, 5000, { respectReset: false });
  assert.ok(merged.visited.dns);
  assert.equal(merged.resetAt, 5000);
});

test('normaliseProgress repairs a missing or invalid resetAt', () => {
  assert.equal(normaliseProgress({}).resetAt, 0);
  assert.equal(normaliseProgress({ resetAt: 'x' }).resetAt, 0);
  assert.equal(normaliseProgress({ resetAt: -4 }).resetAt, 0);
  assert.equal(normaliseProgress({ resetAt: 123 }).resetAt, 123);
});
