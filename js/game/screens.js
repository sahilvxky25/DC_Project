/** game screens: home, zone, profile and daily challenge. All render into #dash. */
import { DC } from '../core/state.js';
import { P } from '../core/storage.js';
import { $, esc } from '../core/utils.js';
import { ACH } from '../app/progress.js';
import { ZONES, META, TOOLS, LAB, FACTS } from './data.js';
import { dailyIndex, dayNum, levelFor } from './rules.js';
import { BADGES, MEDALS, addXp, hasBadge, isDone, medal, quizIds, streak, xp, checkMeta } from './store.js';
import { LEVEL_LABELS, runQuiz } from './flow.js';
import { boom } from './ui.js';
import { addMistake } from '../core/mistakes.js';
import { recordLearningEvent } from '../core/learning-analytics.js';
import { learningPathDashboardHTML } from '../app/learning-path.js';
import { DAILY_MISSIONS, getDailyMissionState, getSkillXp, SKILL_CATALOG } from './gamification-v2.js';

// Pick a different fact from the one most recently shown in this app session.
let lastFactIndex = -1;
function getRandomFact() {
  if (FACTS.length === 0) return '';
  if (FACTS.length === 1) return FACTS[0];

  let index;
  do {
    index = Math.floor(Math.random() * FACTS.length);
  } while (index === lastFactIndex);

  lastFactIndex = index;
  return FACTS[index];
}

const mods = () => DC.mods;
const byId = id => mods().find(m => m.id === id);
const zoneMods = z => Object.keys(META).filter(id => META[id].z === z && byId(id));
const zoneOf = id => ZONES.find(z => z.id === META[id].z);
const tone = z => (z ? `--l:${z.l};--d:${z.d}` : '--l:#fff3c4;--d:#f2b705');
const bar = pct => `<div class="gprog"><i style="width:${pct}%"></i></div>`;

const card = (href, e, title, sub, z, extra = '') =>
  `<a class="gcard" href="${href}" style="${tone(z)}"><span class="ge">${e}</span><b>${title}</b><small>${sub}</small>${extra}</a>`;

/** The module the learner should do next: the last one opened if unfinished, else the first unfinished quiz module. */
function nextUp() {
  const last = byId(P.last);
  if (last && META[last.id] && META[last.id].q && !isDone(last.id)) return last;
  const id = ZONES.flatMap(z => zoneMods(z.id)).find(i => META[i].q && !isDone(i));
  return byId(id) || byId('framing') || mods()[0];
}

export function renderHome() {
  const root = $('#dash'), l = levelFor(xp()), q = quizIds(), done = q.filter(isDone).length;
  const nu = nextUp(), nz = zoneOf(nu.id), dayDone = P.stats.dailyDay === dayNum();
  const medals = q.reduce((s, id) => s + (medal(id) ? 1 : 0), 0);
  const badgeIds = Object.keys(BADGES);
  root.innerHTML = `<div class="ghome">
    <div class="ghero">
      <a class="gcard big-card" href="#/m/${nu.id}" style="${tone(nz)}"><span class="ge">${META[nu.id].e}</span><small>▶ Continue</small><b>${nu.title}</b>
        <small>${META[nu.id].d} · Watch → Play → Quiz → Badge</small>${bar((done / q.length) * 100)}<small>${done} of ${q.length} quiz modules finished</small><span class="btn">PLAY</span></a>
      <a class="gcard" href="#/daily" style="--l:#ffe9a8;--d:#8a5cff"><span class="ge">⭐</span><small>Daily challenge</small><b>${dayDone ? 'Done today ✅' : 'One question, +50 XP'}</b><small>${dayDone ? 'Come back tomorrow for a new one.' : 'A fresh question every day.'}</small><span class="btn ghost sm">${dayDone ? 'REVIEW' : 'START'}</span></a>
      <div class="gcard static" style="--l:#fff;--d:#ffffff22"><small>Your level</small><b>Lv ${l.n} · ${l.title}</b>${bar((l.into / l.size) * 100)}
        <div class="gstats"><span>🔥 <b>${streak()}</b> day streak</span><span>⭐ <b>${xp()}</b> XP</span><span>🏅 <b>${medals}</b> medals</span></div></div>
    </div>
    ${learningPathDashboardHTML()}
    <a class="osi-home-card" href="#/m/osi-journey"><span class="osi-home-icon">🌐</span><span><b>Interactive OSI Layer Journey</b><small>Follow a message through all 7 layers, from sender to receiver</small></span><strong>Start journey →</strong></a>
    <a class="mistake-home-card" href="#/mistakes"><span class="mistake-home-icon">📓</span><span><b>Mistake Notebook</b><small>Review incorrect quiz answers and practise weak topics</small></span><strong>Review mistakes →</strong></a>
    <a class="mistake-home-card" href="#/insights"><span class="mistake-home-icon">📊</span><span><b>My Learning Insights</b><small>Find topics that need more practice and track your learning patterns</small></span><strong>View insights →</strong></a>
    <a class="mistake-home-card" href="#/missions"><span class="mistake-home-icon">🎯</span><span><b>Daily Missions</b><small>Three learning objectives with XP rewards, practical practice and revision</small></span><strong>View missions →</strong></a>
    <h3 class="gh">Zones</h3>
    <div class="ggrid">${ZONES.map(z => {
      const ids = zoneMods(z.id).filter(i => META[i].q), n = ids.filter(isDone).length;
      return card('#/zone/' + z.id, z.e, z.name, z.blurb, z, `${bar(ids.length ? (n / ids.length) * 100 : 0)}<small>${n}/${ids.length} modules</small>`);
    }).join('')}${card('#/profile', '🏅', 'Badges', `${Object.keys(BADGES).filter(hasBadge).length} of ${badgeIds.length} unlocked`, null)}</div>
    <h3 class="gh">Core lab · follow one message end to end</h3>
    <div class="ggrid four">${LAB.map((s, i) => card('#/lab/' + i, s[0], `${i + 1}. ${s[1]}`, s[2], null, P.visited['lab' + i] ? '<small>✅ visited</small>' : '')).join('')}</div>
    <h3 class="gh">Toolbox · free play</h3>
    <div class="ggrid">${TOOLS.filter(byId).map(id => card('#/m/' + id, META[id].e, byId(id).title, byId(id).desc.split('.')[0] + '.', null, P.visited[id] ? '<small>✅ opened</small>' : '')).join('')}</div>
    <div class="gcols">
      <div class="gcard static" style="--l:#ffe9a8;--d:#8a5cff"><small>💡 Did you know?</small><b>${esc(getRandomFact())}</b></div>
      <div class="gcard static" style="--l:#fff;--d:#ffffff22"><small>🏅 Recent badges</small><div class="gbadges">${badgeIds.slice(0, 8).map(b => `<span class="gbadge ${hasBadge(b) ? '' : 'lock'}" title="${esc(BADGES[b][0])}">${hasBadge(b) ? BADGES[b][1] : '?'}</span>`).join('')}</div>
        <a class="btn ghost sm" href="#/profile">See all →</a></div>
    </div>
    <p class="gfoot">Tap an underlined word anywhere to see what it means. Simulations run in your browser and never touch your real network.</p></div>`;
}

export function renderZone(id) {
  const z = ZONES.find(x => x.id === id);
  if (!z) return renderHome();
  const ids = zoneMods(id), q = ids.filter(i => META[i].q), n = q.filter(isDone).length;
  const nextZ = ZONES[(ZONES.indexOf(z) + 1) % ZONES.length];
  $('#dash').innerHTML = `<div class="ghome" style="${tone(z)}">
    <a class="gback" href="#/">‹ Map</a>
    <div class="gcard static zhead"><span class="ge">${z.e}</span><div><h2>${z.name} zone</h2><small>${z.blurb}</small>${bar(q.length ? (n / q.length) * 100 : 0)}<small>${n}/${q.length} modules finished${hasBadge('z_' + id) ? ' · 🏆 Zone master' : ''}</small></div></div>
    <div class="ggrid wide">${ids.map(mid => {
      const m = byId(mid), mt = META[mid];
      return `<div class="gcard mod" style="${tone(z)}"><span class="ge">${mt.e}</span><b>${m.title}</b>
        <div class="gmeta"><span class="gchip">${mt.d}</span><span>${MEDALS[medal(mid)]}</span></div><small>${esc(m.desc)}</small>
        <div class="gactions"><a class="btn sm" href="#/m/${mid}">${medal(mid) ? 'Play again' : 'Start'}</a><a class="btn ghost sm" href="#/m/${mid}/play">🧪 Free play</a></div></div>`;
    }).join('')}</div>
    <div class="gcols"><a class="gcard" href="#/zone/${nextZ.id}" style="--l:${nextZ.l};--d:${nextZ.d}"><span class="ge">${nextZ.e}</span><small>Next zone</small><b>${nextZ.name}</b><small>${nextZ.blurb}</small></a>
      <a class="gcard" href="#/profile" style="--l:#fff3c4;--d:#f2b705"><span class="ge">🏅</span><small>Your badges</small><b>${Object.keys(BADGES).filter(hasBadge).length} unlocked</b></a></div></div>`;
}

export function renderProfile() {
  const l = levelFor(xp()), q = quizIds();
  const tile = (e, t, sub, on) => `<div class="gcard static badge ${on ? '' : 'lock'}" style="--l:#fff3c4;--d:#f2b705"><span class="ge">${on ? e : '🔒'}</span><b>${esc(t)}</b><small>${esc(sub)}</small></div>`;
  $('#dash').innerHTML = `<div class="ghome"><a class="gback" href="#/">‹ Map</a>
    <div class="ghero"><div class="gcard static" style="--l:#d9ccff;--d:#8a5cff"><small>Level</small><b>Lv ${l.n} · ${l.title}</b>${bar((l.into / l.size) * 100)}<small>${l.into}/${l.size} XP to Lv ${l.n + 1}</small></div>
      <div class="gcard static" style="--l:#ffe9a8;--d:#f2a30a"><small>Streak</small><b>🔥 ${streak()} days</b><small>Learn a little every day to keep it.</small></div>
      <div class="gcard static" style="--l:#d4f5cf;--d:#21b573"><small>Total XP</small><b>⭐ ${xp()}</b><small>${q.filter(isDone).length}/${q.length} quiz modules finished</small></div></div>
    <h3 class="gh">Special badges</h3><div class="ggrid">${Object.keys(BADGES).map(b => tile(BADGES[b][1], b === 'egg' && !hasBadge(b) ? '???' : BADGES[b][0], BADGES[b][2], hasBadge(b))).join('')}</div>
    <h3 class="gh">Module medals</h3><div class="ggrid">${q.filter(byId).map(id => { const m = medal(id); return tile(MEDALS[m], byId(id).title, ['Not earned yet', 'Bronze', 'Silver', 'Gold'][m], m > 0); }).join('')}</div>
    <h3 class="gh">Skill XP</h3><div class="ggrid">${SKILL_CATALOG.map(skill => tile('⭐', skill.title, `${getSkillXp(skill.id)} skill XP`, getSkillXp(skill.id) > 0)).join('')}</div>
    <h3 class="gh">Lab achievements</h3><div class="ggrid">${ACH.map(a => tile(a.icon, a.name, a.desc, !!P.ach[a.id])).join('')}</div>
    <h3 class="gh">Recent core-lab runs</h3>${P.runs.length ? `<div class="gcard static" style="--l:#fff;--d:#ffffff22"><table class="gruns"><tbody>${P.runs.slice(0, 5).map(r => `<tr><td>${new Date(r.ts || 0).toLocaleString()}</td><td>${r.packets} packets</td><td>${r.loss}% loss</td><td>${r.retries} retries</td><td>${r.ok ? '✅ delivered' : '⚠️ incomplete'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="gfoot">No runs yet. Try the core lab!</p>'}
    <div class="gcols"><a class="gcard" href="#/m/challenges" style="--l:#ffd1e1;--d:#ec4f9c"><span class="ge">🎯</span><b>Challenges and checks</b><small>Extra practice with levels 1 to 5.</small></a>
      <a class="gcard" href="#/m/glossary" style="--l:#bfe3ff;--d:#2f8cff"><span class="ge">📖</span><b>Glossary</b><small>Every term, searchable.</small></a></div></div>`;
}

export function renderDaily() {
  const all = Object.keys(META).filter(i => META[i].q && byId(i)).flatMap(i => META[i].q), day = dayNum();
  const q = all[dailyIndex(day, all.length)];
  const dailyModuleId = Object.keys(META).find(id => META[id].q?.includes(q)) || 'daily';
  const dailyModuleTitle = byId(dailyModuleId)?.title || 'Daily challenge';
  $('#dash').innerHTML = `<div class="ghome"><a class="gback" href="#/">‹ Map</a><h2 class="gh">⭐ Daily challenge</h2>
    <div class="gstage" id="gstage"></div><div class="gbar"><button class="btn big" id="gnext" type="button" hidden></button></div></div>`;
  const stage = $('#gstage'), next = $('#gnext');
  if (P.stats.dailyDay === day) {
    stage.innerHTML = '<div class="greward"><div class="gmedal">✅</div><h3>Already done today</h3><p>Come back tomorrow for a new question.</p></div>';
    next.hidden = false; next.textContent = 'Back to map ▸'; next.onclick = () => (location.hash = '#/');
    return;
  }
  runQuiz(stage, [q], ['Bonus'], right => {
    P.stats.dailyDay = day;
    addXp(right ? 50 : 5);
    checkMeta();
    if (right) boom();
    stage.innerHTML = `<div class="greward"><div class="gmedal">${right ? '🌟' : '💪'}</div><h3>+${right ? 50 : 5} XP</h3><p>${right ? 'Correct! See you tomorrow.' : 'Good try. Every question teaches something.'}</p></div>`;
    next.textContent = 'Back to map ▸'; next.hidden = false; next.onclick = () => (location.hash = '#/');
  }, {
    onAnswer: item => recordLearningEvent({
      type: 'quiz', moduleId: dailyModuleId, topicId: dailyModuleId, topicTitle: dailyModuleTitle,
      correct: item.correct, questionId: dailyModuleId + '::' + item.question,
      attemptId: item.attemptId, durationMs: item.durationMs, difficulty: item.difficulty,
      source: 'daily-quiz',
    }),
    onIncorrect: item => addMistake({ ...item, moduleId: dailyModuleId, moduleTitle: dailyModuleTitle }),
  });
}

/** Three repeatable daily objectives, persisted in the existing progress/achievement merge model. */
export function renderMissions() {
  const state = getDailyMissionState();
  const dateLabel = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  $('#dash').innerHTML = `<div class="ghome"><a class="gback" href="#/">‹ Map</a>
    <div class="gcard static" style="--l:#ffe9a8;--d:#8a5cff">
      <span class="ge">🎯</span><small>DAILY MISSIONS · ${esc(dateLabel)}</small>
      <b>${state.completed}/${state.total} objectives completed</b>
      ${bar((state.completed / state.total) * 100)}
      <small>Complete all three to unlock an extra ${state.bonus} XP bonus.</small>
    </div>
    <div class="ggrid wide">${state.missions.map(mission => `
      <div class="gcard ${mission.completed ? 'static' : ''}" style="--l:${mission.completed ? '#d4f5cf' : '#fff3c4'};--d:${mission.completed ? '#21b573' : '#f2a30a'}">
        <span class="ge">${mission.completed ? '✅' : mission.icon}</span>
        <b>${esc(mission.title)}</b><small>${esc(mission.description)}</small>
        <div class="gmeta"><span class="gchip">${mission.completed ? 'Completed' : 'In progress'}</span><b>+${mission.reward} XP</b></div>
      </div>`).join('')}</div>
    <div class="gcard static"><b>Full completion bonus</b><small>${state.bonusClaimed ? 'Already claimed today.' : 'Earned automatically when all three missions are complete.'}</small><b>+${state.bonus} XP</b></div>
    <p class="gfoot">Missions reset at your local midnight. Complete a module quiz, a qualifying practical simulation and a Quick Revision activity.</p>
  </div>`;
}
