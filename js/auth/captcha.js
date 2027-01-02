/**
 * Local CAPTCHA widget for the sign-in / sign-up form.
 *
 * Renders a distorted code on a canvas (or, on request or if canvas is unavailable, a written
 * arithmetic question that screen readers can read). Nothing is sent to any third party. See
 * captcha-core.js for the limits of a browser-side check.
 */
import { createCaptcha, randomInt } from './captcha-core.js';

const MESSAGES = {
  empty: 'Enter the security code to continue.',
  wrong: 'That security code was not correct. A new one has been generated.',
  expired: 'The security code expired. A new one has been generated.',
  locked: 'Too many incorrect attempts. A new security code has been generated.',
  none: 'The security check was not ready. A new one has been generated.',
};

const HINTS = {
  image: 'Type the characters shown in the image. It is not case-sensitive.',
  text: 'Answer the question using digits.',
};

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** Draw `code` onto `canvas` with jitter, noise and a sine-wave distortion. Returns false if canvas is unusable. */
function drawCode(canvas, code) {
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return false;
  const { width: w, height: h } = canvas;
  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  const g = off.getContext('2d');
  if (!g) return false;

  g.fillStyle = '#f4f7fb';
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 140; i++) {
    g.fillStyle = `rgba(${randomInt(120) + 60},${randomInt(120) + 60},${randomInt(120) + 60},.35)`;
    g.fillRect(randomInt(w), randomInt(h), 2, 2);
  }

  const step = (w - 24) / code.length;
  [...code].forEach((ch, i) => {
    g.save();
    g.font = `bold ${30 + randomInt(10)}px "Segoe UI", Arial, sans-serif`;
    g.fillStyle = `hsl(${randomInt(360)},55%,${22 + randomInt(14)}%)`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.translate(12 + step * i + step / 2, h / 2 + randomInt(10) - 5);
    g.rotate(((randomInt(41) - 20) * Math.PI) / 180);
    g.fillText(ch, 0, 0);
    g.restore();
  });
  for (let i = 0; i < 4; i++) {
    g.strokeStyle = `hsla(${randomInt(360)},50%,35%,.55)`;
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(0, randomInt(h));
    g.bezierCurveTo(w / 3, randomInt(h), (2 * w) / 3, randomInt(h), w, randomInt(h));
    g.stroke();
  }

  const amplitude = 2 + randomInt(3);
  const period = 38 + randomInt(28);
  const phase = randomInt(628) / 100;
  ctx.fillStyle = '#f4f7fb'; // the wave shifts columns vertically; keep the exposed edges opaque
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x++) {
    const dy = Math.round(Math.sin((x / period) * 2 * Math.PI + phase) * amplitude);
    ctx.drawImage(off, x, 0, 1, h, x, dy, 1, h);
  }
  return true;
}

/**
 * Build the widget inside `root` and return its controller.
 * @param {HTMLElement} root
 * @returns {{verify:()=>{ok:boolean,message:string}, reset:()=>void, focus:()=>void}}
 */
export function mountCaptcha(root) {
  const core = createCaptcha();
  let mode = 'image';

  const label = el('label', { htmlFor: 'captcha-input', id: 'captcha-label', textContent: 'Security check' });
  const canvas = el('canvas', { className: 'captcha-canvas', width: 200, height: 64 });
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'Security code image. If you cannot read it, choose the text question option.');
  const question = el('p', { className: 'captcha-question', id: 'captcha-question', hidden: true });
  const refresh = el('button', { className: 'captcha-refresh', type: 'button', textContent: '↻' });
  refresh.setAttribute('aria-label', 'Get a new security check');
  refresh.title = 'Get a new security check';
  const input = el('input', { id: 'captcha-input', name: 'captcha', type: 'text', maxLength: 12, placeholder: 'Enter the code' });
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocapitalize', 'characters');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('aria-describedby', 'captcha-hint');
  const hint = el('small', { className: 'captcha-hint', id: 'captcha-hint' });
  const toggle = el('button', { className: 'captcha-mode', type: 'button' });
  const live = el('span', { className: 'captcha-live' });
  live.setAttribute('role', 'status');
  live.setAttribute('aria-live', 'polite');

  root.classList.add('captcha');
  root.replaceChildren(
    label,
    el('div', { className: 'captcha-box' }, el('div', { className: 'captcha-display' }, canvas, question), refresh),
    input, hint, toggle, live,
  );

  function render() {
    // The image code is drawn, never written into the DOM; only the text question is.
    const challenge = core.issue(mode);
    if (challenge.mode === 'image' && !drawCode(canvas, challenge.display)) {
      mode = 'text'; // canvas unavailable: fall back to the accessible question
      return render();
    }
    const imageMode = challenge.mode === 'image';
    canvas.hidden = !imageMode;
    question.hidden = imageMode;
    question.textContent = imageMode ? '' : challenge.display;
    input.value = '';
    input.placeholder = imageMode ? 'Enter the code' : 'Your answer';
    input.setAttribute('inputmode', imageMode ? 'text' : 'numeric');
    input.setAttribute('aria-describedby', imageMode ? 'captcha-hint' : 'captcha-hint captcha-question');
    hint.textContent = HINTS[challenge.mode];
    toggle.textContent = imageMode ? 'Can’t read it? Use a text question instead' : 'Use an image code instead';
  }

  refresh.addEventListener('click', () => { render(); live.textContent = 'A new security check is ready.'; input.focus(); });
  toggle.addEventListener('click', () => {
    mode = mode === 'image' ? 'text' : 'image';
    render();
    live.textContent = mode === 'text' ? 'Text question shown.' : 'Image code shown.';
    input.focus();
  });
  render();

  return {
    /** Check the answer. On any failure a new challenge is issued; the caller shows `message`. */
    verify() {
      const result = core.check(input.value);
      if (result.ok) return { ok: true, message: '' };
      if (result.reason !== 'empty') render();
      input.focus();
      return { ok: false, message: MESSAGES[result.reason] || MESSAGES.wrong };
    },
    /** Issue a fresh challenge (after every attempt, and when the form mode changes). */
    reset() { render(); },
    focus() { input.focus(); },
  };
}
