import test from 'node:test';
import assert from 'node:assert/strict';
import { CAPTCHA_ALPHABET, createCaptcha, normaliseAnswer, randomInt } from '../js/auth/captcha-core.js';

// Deterministic generator: cycles through the given numbers (each reduced into range).
const seq = (...values) => { let i = 0; return max => values[i++ % values.length] % max; };

test('randomInt stays in range, hits every value and rejects bad bounds', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) { const n = randomInt(7); assert.ok(n >= 0 && n < 7); seen.add(n); }
  assert.equal(seen.size, 7);
  assert.throws(() => randomInt(0), RangeError);
  assert.throws(() => randomInt(1.5), RangeError);
});

test('image codes use only unambiguous characters and the requested length', () => {
  const captcha = createCaptcha({ length: 6 });
  for (let i = 0; i < 200; i++) {
    const { mode, display } = captcha.issue('image');
    assert.equal(mode, 'image');
    assert.equal(display.length, 6);
    assert.ok([...display].every(ch => CAPTCHA_ALPHABET.includes(ch)));
  }
  assert.ok(!/[IO01]/.test(CAPTCHA_ALPHABET));
  assert.equal(CAPTCHA_ALPHABET.length, 32);
});

test('a correct image answer passes, ignoring case and spaces, and is single-use', () => {
  const captcha = createCaptcha();
  const { display } = captcha.issue('image');
  assert.deepEqual(captcha.check(' ' + display.toLowerCase().split('').join(' ') + ' '), { ok: true, reason: 'ok' });
  assert.equal(captcha.check(display).reason, 'none'); // consumed: cannot be replayed
  assert.equal(captcha.pending, false);
});

test('text questions are arithmetic in words with a digit answer', () => {
  // rng calls: a, b, op -> a = 6+1 = 7... use explicit sequence: a=(6)+1=7, b=(2)+1=3, op=0 (plus)
  const plus = createCaptcha({ rng: seq(6, 2, 0) });
  assert.match(plus.issue('text').display, /seven plus three/);
  assert.equal(plus.check('10').ok, true);
  // subtraction with the smaller number first is swapped so the result is never negative
  const minus = createCaptcha({ rng: seq(2, 6, 1) });
  assert.match(minus.issue('text').display, /seven minus three/);
  assert.equal(minus.check('4').ok, true);
  const times = createCaptcha({ rng: seq(8, 8, 2) });
  assert.match(times.issue('text').display, /nine times nine/);
  assert.equal(times.check('81').ok, true);
});

test('every operand/operator combination gives a correct, non-negative integer answer', () => {
  const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  for (let a = 0; a < 9; a++) for (let b = 0; b < 9; b++) for (let op = 0; op < 3; op++) {
    const captcha = createCaptcha({ rng: seq(a, b, op) });
    const { display } = captcha.issue('text');
    const [, first, operator, second] = display.match(/^What is (\w+) (plus|minus|times) (\w+)\?/);
    const n1 = words.indexOf(first) + 1, n2 = words.indexOf(second) + 1;
    const expected = operator === 'plus' ? n1 + n2 : operator === 'minus' ? n1 - n2 : n1 * n2;
    assert.ok(expected >= 0, display);
    assert.equal(captcha.check(String(expected)).ok, true, display);
  }
});

test('wrong answers count attempts, then the challenge is locked and discarded', () => {
  const captcha = createCaptcha({ maxAttempts: 3 });
  const { display } = captcha.issue('image');
  const wrong = display === 'AAAAA' ? 'BBBBB' : 'AAAAA';
  assert.deepEqual(captcha.check(wrong), { ok: false, reason: 'wrong', attemptsLeft: 2 });
  assert.deepEqual(captcha.check(wrong), { ok: false, reason: 'wrong', attemptsLeft: 1 });
  assert.deepEqual(captcha.check(wrong), { ok: false, reason: 'locked' });
  // even the right answer no longer works once locked
  assert.equal(captcha.check(display).ok, false);
  assert.equal(captcha.check(display).reason, 'none');
});

test('an empty answer is rejected without costing an attempt', () => {
  const captcha = createCaptcha({ maxAttempts: 1 });
  const { display } = captcha.issue('image');
  assert.equal(captcha.check('   ').reason, 'empty');
  assert.equal(captcha.check('').reason, 'empty');
  assert.equal(captcha.check(undefined).reason, 'empty');
  assert.equal(captcha.check(display).ok, true);
});

test('challenges expire after the time limit and not before', () => {
  let t = 1_000;
  const captcha = createCaptcha({ now: () => t, ttlMs: 60_000 });
  const code = captcha.issue('image').display;
  t += 60_000; // exactly at the limit is still valid
  assert.equal(captcha.check(code).ok, true);

  const late = createCaptcha({ now: () => t, ttlMs: 60_000 });
  const lateCode = late.issue('image').display;
  t += 60_001;
  assert.equal(late.check(lateCode).reason, 'expired');
  assert.equal(late.check(lateCode).reason, 'none');
});

test('issuing a new challenge invalidates the previous one', () => {
  const captcha = createCaptcha();
  const first = captcha.issue('image').display;
  const second = captcha.issue('image').display;
  if (first !== second) assert.equal(captcha.check(first).ok, false);
});

test('checking before any challenge was issued fails safely; reset discards the challenge', () => {
  const captcha = createCaptcha();
  assert.equal(captcha.check('ABCDE').reason, 'none');
  const { display } = captcha.issue('image');
  captcha.reset();
  assert.equal(captcha.check(display).reason, 'none');
});

test('normaliseAnswer handles odd input', () => {
  assert.equal(normaliseAnswer(' a-b c '), 'ABC');
  assert.equal(normaliseAnswer(null), '');
  assert.equal(normaliseAnswer(12), '12');
});
