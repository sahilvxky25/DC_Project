/**
 * Gamification 2.0 foundation.
 *
 * This client-side layer adds skill XP, practical completion rewards and three daily missions
 * without replacing the existing lifetime XP, medals, streaks or weekly league data.
 * Client-issued rewards remain provisional until a trusted backend validates learning attempts.
 */
import { P, save } from '../core/storage.js';
import { addXp } from './store.js';
import { dayNum } from './rules.js';
import { SKILL_GROUPS, resolveTopicId } from '../core/topic-catalog.js';

export const DAILY_MISSIONS = [
  { id: 'quiz', title: 'Knowledge check', description: 'Complete one five-question module quiz.', reward: 20, icon: '🧠' },
  { id: 'practical', title: 'Hands-on practice', description: 'Complete a practical simulation with at least 80% success.', reward: 40, icon: '🧪' },
  { id: 'revision', title: 'Quick revision', description: 'Mark one module’s revision notes as reviewed.', reward: 20, icon: '📘' },
];
export const DAILY_COMPLETION_BONUS = 30;
export const SKILL_CATALOG = SKILL_GROUPS;

const today = () => dayNum();
const dayKey = (timestamp) => dayNum(new Date(Number(timestamp) || 0));
const missionKey = (day, id) => 'g_mission_' + day + '_' + id;
// Keep the existing once-per-source/module/local-day reward cap independent of
// event IDs. The key format intentionally matches existing saved reward markers.
const practicalRewardKey = event => 'g_practical_reward_' +
  ['practical', event.source || 'simulator', event.moduleId || event.topicId || 'general', dayKey(event.timestamp)]
    .join('_').replace(/[^a-zA-Z0-9_-]/g, '_');

function skillForTopic(topicId) {
  const topic = resolveTopicId(topicId);
  return SKILL_GROUPS.find(skill => skill.topics.includes(topic))?.id || null;
}

function todaysEvents() {
  return Array.isArray(P.notes?.learningEvents)
    ? P.notes.learningEvents.filter(event => event && dayKey(event.timestamp) === today())
    : [];
}

function missionComplete(id, events) {
  if (id === 'quiz') {
    const questionCounts = new Map();
    events.filter(event => event.type === 'quiz' && event.source === 'module-quiz' && event.attemptId)
      .forEach(event => questionCounts.set(event.attemptId, (questionCounts.get(event.attemptId) || 0) + 1));
    return [...questionCounts.values()].some(count => count >= 5);
  }
  if (id === 'practical') {
    return events.some(event => event.type === 'practical' && event.completed === true && Number(event.score) >= 80);
  }
  if (id === 'revision') return events.some(event => event.type === 'revision');
  return false;
}

/** Awards each daily mission and the all-missions bonus once per local calendar day. */
function evaluateDailyMissions() {
  const day = today();
  const events = todaysEvents();
  const newlyCompleted = [];
  DAILY_MISSIONS.forEach(mission => {
    const key = missionKey(day, mission.id);
    if (!P.ach[key] && missionComplete(mission.id, events)) {
      P.ach[key] = Date.now();
      addXp(mission.reward);
      newlyCompleted.push(mission.id);
    }
  });
  const allDone = DAILY_MISSIONS.every(mission => !!P.ach[missionKey(day, mission.id)]);
  const bonusKey = 'g_mission_bonus_' + day;
  if (allDone && !P.ach[bonusKey]) {
    P.ach[bonusKey] = Date.now();
    addXp(DAILY_COMPLETION_BONUS);
  }
  if (newlyCompleted.length || allDone) save();
  return newlyCompleted;
}

/**
 * Called only after a new learning event has been stored.
 * Practical XP is awarded for a completed attempt with a score >= 80. Learning-event IDs
 * deduplicate individual attempts; the separate practical reward key enforces the daily
 * source/module XP cap even when multiple distinct attempts are recorded.
 */
export function applyGamificationEvent(event) {
  if (!event || !event.id) return { practicalXp: 0, missionIds: [] };
  let practicalXp = 0;
  if (event.type === 'practical' && event.completed === true && Number(event.score) >= 80) {
    const key = practicalRewardKey(event);
    if (!P.ach[key]) {
      const score = Number(event.score);
      practicalXp = score >= 95 ? 50 : score >= 90 ? 40 : 30;
      P.ach[key] = Date.now();
      addXp(practicalXp);
    }
  }
  const missionIds = evaluateDailyMissions();
  save();
  return { practicalXp, missionIds };
}

export function getDailyMissionState() {
  evaluateDailyMissions();
  const day = today();
  const events = todaysEvents();
  const missions = DAILY_MISSIONS.map(mission => ({
    ...mission,
    completed: !!P.ach[missionKey(day, mission.id)] || missionComplete(mission.id, events),
  }));
  const completed = missions.filter(mission => mission.completed).length;
  return {
    day,
    missions,
    completed,
    total: missions.length,
    bonus: DAILY_COMPLETION_BONUS,
    bonusClaimed: !!P.ach['g_mission_bonus_' + day],
    allComplete: completed === missions.length,
  };
}

export function getSkillXp(skillId) {
  const history = Array.isArray(P.notes?.learningEvents) ? P.notes.learningEvents : [];
  return history.reduce((total, event) => {
    if (skillForTopic(event.topicId || event.moduleId) !== skillId) return total;
    if (event.type === 'quiz' || event.type === 'challenge') return total + (event.correct ? 3 : 1);
    if (event.type === 'practical') return total + (event.completed === true && Number(event.score) >= 80 ? 10 : 2);
    if (event.type === 'revision') return total + 2;
    return total;
  }, 0);
}
