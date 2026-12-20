// Merging this phone's progress with the copy saved on the server.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { progress, type Progress } from '../src/lib/progress';

test('merge keeps the most XP, every achievement, the best streak, and the ranked floor', () => {
  progress.load('u1');
  const here = progress.get();
  const saved: Progress = {
    ...here,
    xp: 900,
    unlocked: { 'first-victory': '2026-12-01' },
    streak: { current: 3, best: 5, last: '2026-12-01' },
    days: ['2026-12-01'],
    processed: ['m1'],
  };
  assert.equal(progress.merge('u1', saved, 0), true);
  assert.equal(progress.get().xp, 900);
  assert.ok(progress.get().unlocked['first-victory']);
  assert.equal(progress.get().streak.best, 5);
  assert.deepEqual(progress.get().processed, ['m1']);

  // A ranked-history floor raises XP that was lost before it was saved.
  progress.merge('u1', null, 5375);
  assert.equal(progress.get().xp, 5375);

  // A lower saved copy never lowers anything.
  progress.merge('u1', { ...saved, xp: 10, unlocked: {} }, 0);
  assert.equal(progress.get().xp, 5375);
  assert.ok(progress.get().unlocked['first-victory']);

  // Someone else's progress is ignored.
  assert.equal(progress.merge('someone-else', { ...saved, xp: 99999 }, 0), false);
  assert.equal(progress.get().xp, 5375);
});
