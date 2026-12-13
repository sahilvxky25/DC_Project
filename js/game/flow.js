/**
 * module flow: Watch -> Play -> Quiz -> Reward around any registered module.
 * "Play" is the module's own mount(root), so every simulator keeps working unchanged.
 * Tools (journey, glossary, ...) and free play skip straight to Play with no quiz and no XP.
 */
import { $, esc } from '../core/utils.js';
import { isBookmarked, toggleBookmark } from '../core/bookmarks.js';
import { DC } from '../core/state.js';
import { GROUPS } from '../modules/registry.js';
import { ZONES, META } from './data.js';
import { levelFor, medalFor, quizBadges, quizXp } from './rules.js';
import { MEDALS, addXp, checkMeta, grant, setMedal, visitXp, xp, BADGES, updatePill } from './store.js';
import { boom, gl } from './ui.js';
import { addMistake } from '../core/mistakes.js';
import { createLearningAttemptId, recordLearningEvent } from '../core/learning-analytics.js';

const pos = (i, n) => 8 + (i * 84) / (n - 1);
const shuffle = a => a.map(x => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map(x => x[1]);

/** Quiz runner shared by module quizzes and the daily challenge. `qs` = pipe strings, `labels` = tag per question. */
export function runQuiz(stage, qs, labels, onDone, options = {}) {
  const items = qs.map(s => { const p = s.split('|'); return { q: p[0], a: p[1], o: shuffle(p.slice(1)) }; });
  const next = $('#gnext');
  const attemptId = createLearningAttemptId();
  let i = 0, right = 0, questionStartedAt = Date.now();
  const t0 = Date.now();
  const show = () => {
    const it = items[i];
    questionStartedAt = Date.now();
    next.hidden = true;
    stage.innerHTML = `<div class="gdots">${items.map((_, j) => `<i class="${j < i ? 'on' : j === i ? 'cur' : ''}"></i>`).join('')}</div>
      <span class="gchip">${labels[i]}</span><h3 class="gq">${esc(it.q)}</h3>
      <div class="gopts">${it.o.map(o => `<button class="gopt" type="button">${esc(o)}</button>`).join('')}</div><p class="gfb" aria-live="polite"></p>`;
    stage.querySelectorAll('.gopt').forEach(b => b.addEventListener('click', () => {
      const ok = b.textContent === it.a;
      if (ok) right++;
      if (typeof options.onAnswer === 'function') options.onAnswer({
        question: it.q, selectedAnswer: b.textContent, correctAnswer: it.a,
        options: it.o.slice(), correct: ok, index: i, attemptId,
        durationMs: Date.now() - questionStartedAt, difficulty: labels[i],
      });
      if (!ok && typeof options.onIncorrect === 'function') options.onIncorrect({ question: it.q, selectedAnswer: b.textContent, correctAnswer: it.a, options: it.o.slice() });
      stage.querySelectorAll('.gopt').forEach(x => {
        x.disabled = true;
        if (x.textContent === it.a) x.classList.add('good');
        else if (x === b) x.classList.add('bad');
      });
      stage.querySelector('.gfb').textContent = ok ? '🎉 Correct!' : 'Not quite. The answer is: ' + it.a;
      next.textContent = i < items.length - 1 ? 'Next question ▸' : 'Finish ▸';
      next.hidden = false;
      next.onclick = () => (++i < items.length ? show() : onDone(right, (Date.now() - t0) / 1000));
    }));
  };
  show();
}

export const LEVEL_LABELS = ['Easy', 'Easy', 'Medium', 'Medium', 'Hard'];

/** Applies the result of a finished module quiz to XP, medals and badges. Returns what to show. */
function applyResult(id, right, total, secs) {
  const gained = quizXp(right, total), m = medalFor(right, total);
  const before = levelFor(xp()).n;
  setMedal(id, m);
  addXp(gained);
  const fresh = quizBadges({ correct: right, total, secs, hour: new Date().getHours() }).filter(b => grant(b));
  fresh.push(...checkMeta());
  updatePill();
  return { gained, m, fresh, levelUp: levelFor(xp()).n > before };
}

export function renderFlow(mod, root, freePlay) {
  const meta = META[mod.id] || { z: 'tools', d: 'Easy', e: '🧩' };
  const zone = ZONES.find(z => z.id === meta.z);
  const hasFlow = !!(meta.q && meta.w) && !freePlay;
  const g = GROUPS.find(x => x.id === mod.group);
  const back = zone ? `#/zone/${zone.id}` : '#/';
  const order = [...Object.keys(META).filter(id => META[id].z === meta.z && DC.mods.some(m => m.id === id))];
  const nextMod = DC.mods.find(m => m.id === order[order.indexOf(mod.id) + 1]);
  const style = zone ? `--l:${zone.l};--d:${zone.d}` : '--l:#fff3c4;--d:#f2b705';
  let phase = hasFlow ? 'watch' : 'play', timer = 0, inner = null;
  let hasWatched = false, hasPlayed = false, res = null;

  root.innerHTML = `<div class="gflow" style="${style}">
    <div class="gtop"><a class="gback" href="${back}">‹ ${zone ? zone.name : 'Toolbox'}</a>
      <h2><span class="ge">${meta.e}</span> ${mod.title}</h2>
      <span class="gchip">${meta.q ? meta.d : 'Free play'}</span><span class="gchip module-time-chip">⏱ ${mod.duration || 10} min estimated</span><button class="btn ghost sm" id="moduleBookmark" type="button" aria-pressed="${isBookmarked(mod.id)}">${isBookmarked(mod.id) ? '★ Bookmarked' : '☆ Bookmark'}</button></div>
    <div class="gsteps" id="gsteps"></div>
    <div class="gstage" id="gstage"></div>
    <div class="gbar"><button class="btn big" id="gnext" type="button" hidden></button></div>
    <div class="gcols">
      <details class="gwhy" open><summary>Why does this matter?</summary><p>${gl(mod.desc)}</p>
        ${mod.obj ? `<ul>${mod.obj.map(o => `<li>${gl(o)}</li>`).join('')}</ul>` : ''}</details>
      <div class="gcard static"><b>${g ? g.name : ''}</b><small>${meta.q ? 'Flow: Watch, Play, Quiz, Badge. Your best medal is kept.' : 'A reference tool. Explore as long as you like.'}</small>
        ${nextMod ? `<a class="btn ghost sm" href="#/m/${nextMod.id}">Up next: ${nextMod.title} →</a>` : `<a class="btn ghost sm" href="${back}">Back to ${zone ? zone.name : 'toolbox'} →</a>`}</div>
    </div></div>`;
  const stage = $('#gstage'), next = $('#gnext');
  const bookmarkButton = $('#moduleBookmark');
  bookmarkButton?.addEventListener('click', () => {
    const saved = toggleBookmark(mod.id);
    bookmarkButton.textContent = saved ? '★ Bookmarked' : '☆ Bookmark';
    bookmarkButton.setAttribute('aria-pressed', String(saved));
  });

  const pills = () => {
    const names = { watch: '👀 Watch', play: '🎮 Play', quiz: '❓ Quiz', reward: '🏅 Reward' };
    const locked = { watch: false, play: false, quiz: !hasPlayed, reward: !res };
    const done = { watch: hasWatched, play: hasPlayed, quiz: !!res, reward: false };
    $('#gsteps').innerHTML = hasFlow ? Object.keys(names).map(k =>
      `<button class="gpill2 ${k === phase ? 'on' : ''} ${done[k] ? 'done' : ''}" type="button" data-phase="${k}" ${locked[k] ? 'disabled aria-disabled="true" title="Complete the previous stage first"' : ''} ${k === phase ? 'aria-current="step"' : ''}>${names[k]}</button>`
    ).join('') : '';
  };
  const go = p => {
    if (!['watch', 'play', 'quiz', 'reward'].includes(p)) return;
    if (p === 'quiz' && !hasPlayed) return;
    if (p === 'reward' && !res) return;
    clearTimeout(timer);
    if (inner) { try { inner(); } catch (e) { console.error(e); } inner = null; }
    phase = p;
    pills();
    ({ watch, play, quiz, reward })[p]();
    window.scrollTo(0, 0);
  };
  $('#gsteps').addEventListener('click', event => {
    const button = event.target.closest('button[data-phase]');
    if (button && !button.disabled) go(button.dataset.phase);
  });
  const setNext = (label, fn) => { next.textContent = label; next.hidden = false; next.onclick = fn; };

  function watch() {
    const w = meta.w, n = w.n.length;
    stage.className = 'gstage';
    stage.innerHTML = `<div class="glane">${w.n.map((x, i) => { const [e, t] = x.split('|'); return `<div class="gnode" style="left:${pos(i, n)}%"><b>${e}</b>${t}</div>`; }).join('')}
      <div class="gpkt" id="gpkt" style="left:${pos(0, n)}%">📦</div></div><p class="gcap" id="gcap">Watch the packet travel…</p>`;
    setNext('Skip ▸', () => go('play'));
    let k = 0;
    const tick = () => {
      if (k >= w.s.length) { hasWatched = true; pills(); setNext('Play ▸', () => go('play')); return; }
      const [to, msg, cap] = w.s[k++];
      const p = $('#gpkt'); if (!p) return;
      p.style.left = pos(to, n) + '%'; p.textContent = msg; $('#gcap').innerHTML = gl(cap);
      timer = setTimeout(tick, 2000);
    };
    timer = setTimeout(tick, 600);
  }
  function play() {
    hasPlayed = true;
    pills();
    stage.className = 'gstage play';
    stage.innerHTML = '';
    try { inner = mod.mount(stage) || null; } catch (e) { console.error(e); stage.innerHTML = `<p class="gfb">This module failed to load: ${esc(e.message)}</p>`; }

    // Append a shared revision panel after each module's own content.
    // Curated revision notes take priority; existing learning objectives are the default.
    const revision = Array.isArray(mod.revision) && mod.revision.length
      ? mod.revision
      : Array.isArray(mod.obj) && mod.obj.length
        ? mod.obj
        : [mod.desc];
    const revisionItems = revision.filter(Boolean).slice(0, 8);
    if (revisionItems.length) {
      stage.insertAdjacentHTML('beforeend', `
        <section class="quick-revision" aria-labelledby="quickRevisionTitle">
          <div class="quick-revision-head">
            <div><span class="quick-revision-kicker">REVISION NOTES</span><h3 id="quickRevisionTitle">Quick Revision</h3>
              <p>Short notes for a quick recap.</p><button class="btn ghost sm quick-revision-mark" type="button">Mark as revised</button></div>
            <button class="btn ghost sm quick-revision-copy" type="button">Copy short notes</button>
          </div>
          <ol>${revisionItems.map(item => `<li>${esc(item)}</li>`).join('')}</ol>
          <p class="quick-revision-status" aria-live="polite"></p>
        </section>`);
      const revisionPanel = stage.querySelector('.quick-revision');
      const copyButton = revisionPanel.querySelector('.quick-revision-copy');
      const revisionButton = revisionPanel.querySelector('.quick-revision-mark');
      revisionButton.addEventListener('click', () => {
        recordLearningEvent({ type: 'revision', moduleId: mod.id, topicId: mod.id, topicTitle: mod.title });
        revisionButton.textContent = '✓ Revision recorded';
        revisionButton.disabled = true;
      });
      const status = revisionPanel.querySelector('.quick-revision-status');
      copyButton.addEventListener('click', async () => {
        const notes = [`Quick Revision — ${mod.title}`, ...revisionItems.map((item, i) => `${i + 1}. ${item}`)].join('\\n');
        try {
          if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(notes);
          } else {
            const field = document.createElement('textarea');
            field.value = notes;
            field.style.position = 'fixed';
            field.style.opacity = '0';
            document.body.appendChild(field);
            field.select();
            const copied = document.execCommand('copy');
            field.remove();
            if (!copied) throw new Error('Copy unavailable');
          }
          status.textContent = 'Revision notes copied.';
        } catch {
          status.textContent = 'Could not copy automatically. You can select the notes and copy them.';
        }
      });
    }
    if (meta.q && !freePlay) setNext('Ready for the quiz ▸', () => go('quiz'));
    else if (!meta.q) { visitXp(mod.id); setNext(nextMod ? 'Next: ' + nextMod.title + ' ▸' : 'Done ▸', () => (location.hash = nextMod ? '#/m/' + nextMod.id : back)); }
    else setNext('Back to ' + zone.name + ' ▸', () => (location.hash = back));
  }
  function quiz() {
    stage.className = 'gstage';
    runQuiz(stage, meta.q, LEVEL_LABELS, (r, secs) => { res = applyResult(mod.id, r, meta.q.length, secs); res.right = r; if (res.m > 0) boom(); go('reward'); }, {
      onAnswer: item => recordLearningEvent({
        type: 'quiz', moduleId: mod.id, topicId: mod.id, topicTitle: mod.title,
        correct: item.correct, questionId: mod.id + '::' + item.question,
        attemptId: item.attemptId, durationMs: item.durationMs, difficulty: item.difficulty,
        source: 'module-quiz',
      }),
      onIncorrect: item => addMistake({ ...item, moduleId: mod.id, moduleTitle: mod.title }),
    });
  }
  function reward() {
    stage.className = 'gstage';
    const l = levelFor(xp());
    stage.innerHTML = `<div class="greward"><div class="gmedal">${MEDALS[res.m]}</div><h3>${res.right}/${meta.q.length} correct · +${res.gained} XP</h3>
      <p>${['No medal this time. Watch again and retry!', 'Bronze medal. Nice start!', 'Silver medal. Almost perfect!', 'Gold medal. Perfect score!'][res.m]}</p>
      ${res.levelUp ? `<p class="gup">🎉 Level up! You are now Lv ${l.n} · ${l.title}</p>` : ''}
      ${res.fresh.map(b => `<p class="gnew">${BADGES[b][1]} New badge: <b>${BADGES[b][0]}</b></p>`).join('')}
      <div class="gprog"><i style="width:${(l.into / l.size) * 100}%"></i></div><small>Lv ${l.n} · ${l.title} · ${l.into}/${l.size} XP to next level</small>
      <div class="gactions"><button class="btn ghost" id="gretry" type="button">↻ Retry quiz</button><button class="btn ghost" id="gwatch" type="button">👀 Watch again</button></div></div>`;
    $('#gretry').onclick = () => go('quiz');
    $('#gwatch').onclick = () => go('watch');
    setNext(nextMod ? 'Next: ' + nextMod.title + ' ▸' : 'Back to ' + zone.name + ' ▸', () => (location.hash = nextMod ? '#/m/' + nextMod.id : back));
  }
  pills();
  go(phase);
  return () => { clearTimeout(timer); if (inner) inner(); };
}

