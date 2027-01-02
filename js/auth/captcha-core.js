/**
 * Local CAPTCHA logic: challenge generation and answer checking. No DOM, network or third party.
 *
 * Two challenge modes share one session object:
 *   - 'image': a random code drawn on a canvas by captcha.js (the code is never put in the DOM);
 *   - 'text':  a small arithmetic question written in words, which screen readers can read.
 *
 * The answer lives only in this closure. A challenge is single-use, expires after a few minutes and
 * is discarded after too many wrong answers.
 *
 * IMPORTANT: this runs in the visitor's browser, so it adds friction for casual automation and
 * accidental repeats; it is NOT a security boundary. A script that talks to the Firebase
 * Authentication API directly never sees it. Real abuse protection has to be enforced server-side
 * (Firebase App Check / reCAPTCHA Enterprise, or a server-verified challenge).
 */

/** 32 symbols (no I, O, 0, 1), so a masked random byte maps evenly onto the alphabet. */
export const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** Uniform random integer in [0, max) from the browser's cryptographic generator. */
export function randomInt(max) {
  if (!Number.isInteger(max) || max < 1) throw new RangeError('max must be a positive integer');
  const limit = Math.floor(0x100000000 / max) * max;
  const buffer = new Uint32Array(1);
  do { globalThis.crypto.getRandomValues(buffer); } while (buffer[0] >= limit);
  return buffer[0] % max;
}

/** Case-, space- and dash-insensitive form used to compare answers. */
export const normaliseAnswer = value => String(value ?? '').trim().replace(/[\s-]+/g, '').toUpperCase();

function makeImageChallenge(rng, length) {
  let code = '';
  for (let i = 0; i < length; i++) code += CAPTCHA_ALPHABET[rng(CAPTCHA_ALPHABET.length)];
  return { answer: code, display: code };
}

function makeTextChallenge(rng) {
  let a = rng(9) + 1;
  let b = rng(9) + 1;
  const op = rng(3);
  if (op === 1 && b > a) [a, b] = [b, a]; // keep subtraction results non-negative
  const [word, answer] = op === 0 ? ['plus', a + b] : op === 1 ? ['minus', a - b] : ['times', a * b];
  return {
    answer: String(answer),
    display: `What is ${NUMBER_WORDS[a]} ${word} ${NUMBER_WORDS[b]}? Answer with digits.`,
  };
}

/**
 * @param {{rng?:(max:number)=>number, now?:()=>number, length?:number, ttlMs?:number, maxAttempts?:number}} [options]
 */
export function createCaptcha({
  rng = randomInt, now = Date.now, length = 5, ttlMs = 3 * 60 * 1000, maxAttempts = 3,
} = {}) {
  let active = null;

  return {
    /** Start a new challenge (discarding any previous one). Returns only what is safe to show. */
    issue(mode = 'image') {
      const kind = mode === 'text' ? 'text' : 'image';
      const made = kind === 'text' ? makeTextChallenge(rng) : makeImageChallenge(rng, length);
      active = { ...made, kind, expires: now() + ttlMs, attempts: 0 };
      return { mode: kind, display: made.display, expiresAt: active.expires };
    },

    /**
     * Check an answer.
     * reason: 'ok' | 'empty' | 'wrong' | 'expired' | 'locked' | 'none'. A correct answer consumes the
     * challenge; an empty answer costs no attempt; after maxAttempts wrong answers it is discarded.
     */
    check(value) {
      if (!active) return { ok: false, reason: 'none' };
      if (now() > active.expires) { active = null; return { ok: false, reason: 'expired' }; }
      const given = normaliseAnswer(value);
      if (!given) return { ok: false, reason: 'empty' };
      if (given === normaliseAnswer(active.answer)) { active = null; return { ok: true, reason: 'ok' }; }
      active.attempts += 1;
      if (active.attempts >= maxAttempts) { active = null; return { ok: false, reason: 'locked' }; }
      return { ok: false, reason: 'wrong', attemptsLeft: maxAttempts - active.attempts };
    },

    /** Discard the current challenge. */
    reset() { active = null; },

    /** Whether a challenge is currently waiting for an answer. */
    get pending() { return active !== null; },
  };
}
