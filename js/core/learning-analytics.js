import { P, save } from './storage.js';
import { getTopic, resolveTopicId } from './topic-catalog.js';
import { applyGamificationEvent } from '../game/gamification-v2.js';

const MAX_EVENTS = 5000;
const VALID_TYPES = new Set(['quiz', 'challenge', 'revision', 'practical']);
const events = () => Array.isArray(P.notes?.learningEvents) ? P.notes.learningEvents : [];

export const normaliseTopicId = resolveTopicId;

export function createLearningAttemptId() {
  return 'attempt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
}

function safeDuration(value) {
  const duration = Number(value);
  return Number.isFinite(duration) && duration >= 0 ? Math.min(Math.round(duration), 2 * 60 * 60 * 1000) : null;
}

export function recordLearningEvent(entry = {}) {
  const type = VALID_TYPES.has(entry.type) ? entry.type : null;
  if (!type) return false;

  const moduleId = String(entry.moduleId || '').slice(0, 100);
  const topicId = resolveTopicId(entry.topicId || moduleId, moduleId);
  const topic = getTopic(topicId);
  const timestamp = Number(entry.timestamp);
  const durationMs = safeDuration(entry.durationMs);
  const event = {
    id: String(entry.id || (type === 'practical' && entry.attemptId ? entry.attemptId : 'learn_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10))),
    type,
    moduleId: moduleId || topic?.modules?.[0] || topicId,
    topicId,
    topicTitle: String(topic?.title || entry.topicTitle || entry.topicId || entry.moduleTitle || topicId).slice(0, 100),
    timestamp: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now(),
    ...(entry.correct === undefined ? {} : { correct: Boolean(entry.correct) }),
    ...(entry.score === undefined || entry.score === null || entry.score === '' || !Number.isFinite(Number(entry.score))
      ? {} : { score: Math.max(0, Math.min(100, Number(entry.score))) }),
    ...(entry.completed === undefined ? {} : { completed: Boolean(entry.completed) }),
    ...(entry.difficulty ? { difficulty: String(entry.difficulty).slice(0, 30) } : {}),
    ...(entry.questionId ? { questionId: String(entry.questionId).slice(0, 180) } : {}),
    ...(entry.attemptId ? { attemptId: String(entry.attemptId).slice(0, 120) } : {}),
    ...(durationMs === null ? {} : { durationMs }),
    ...(entry.source ? { source: String(entry.source).slice(0, 40) } : {}),
  };

  const list = events();
  if (list.some(item => item?.id === event.id)) return false;
  list.unshift(event);
  P.notes = P.notes && typeof P.notes === 'object' ? P.notes : {};
  P.notes.learningEvents = list.slice(0, MAX_EVENTS);
  save();
  applyGamificationEvent(event);
  return true;
}

export function recordPracticalAttempt({
  topicId, topicTitle, moduleId, score, completed = true, difficulty = 'medium',
  attemptId, durationMs, source = 'simulator',
} = {}) {
  // Each invocation is a distinct history event unless the caller supplies the same
  // attemptId again to identify a duplicate submission of that actual attempt.
  const learningAttemptId = attemptId || createLearningAttemptId();
  return recordLearningEvent({
    type: 'practical', topicId, topicTitle, moduleId, score, completed, difficulty,
    attemptId: learningAttemptId, durationMs, source,
  });
}

export function getLearningEvents() {
  return events().filter(item => item && typeof item === 'object' && VALID_TYPES.has(item.type));
}
