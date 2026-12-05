import { P, save } from './storage.js';

const MAX_EVENTS = 1200;
const events = () => Array.isArray(P.notes?.learningEvents) ? P.notes.learningEvents : [];

export const normaliseTopicId = value => String(value || 'general')
  .trim().toLowerCase()
  .replace(/&/g, 'and')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-|-$/g, '') || 'general';

export function recordLearningEvent(entry = {}) {
  const type = ['quiz', 'challenge', 'revision', 'practical'].includes(entry.type) ? entry.type : null;
  if (!type) return false;
  const topicId = normaliseTopicId(entry.topicId || entry.moduleId);
  const now = Number(entry.timestamp) || Date.now();
  const event = {
    id: String(entry.id || ('learn_' + now + '_' + Math.random().toString(36).slice(2, 10))),
    type,
    moduleId: String(entry.moduleId || topicId),
    topicId,
    topicTitle: String(entry.topicTitle || entry.topicId || entry.moduleTitle || topicId),
    timestamp: now,
    ...(entry.correct === undefined ? {} : { correct: Boolean(entry.correct) }),
    ...(Number.isFinite(Number(entry.score)) ? { score: Math.max(0, Math.min(100, Number(entry.score))) } : {}),
    ...(entry.completed === undefined ? {} : { completed: Boolean(entry.completed) }),
    ...(entry.difficulty ? { difficulty: String(entry.difficulty) } : {}),
    ...(entry.questionId ? { questionId: String(entry.questionId).slice(0, 180) } : {}),
  };
  const list = events();
  if (list.some(item => item?.id === event.id)) return false;
  list.unshift(event);
  P.notes = P.notes && typeof P.notes === 'object' ? P.notes : {};
  P.notes.learningEvents = list.slice(0, MAX_EVENTS);
  save();
  return true;
}

export function recordPracticalAttempt({ topicId, topicTitle, moduleId, score, completed = true, difficulty = 'medium' } = {}) {
  return recordLearningEvent({
    type: 'practical', topicId, topicTitle, moduleId, score, completed, difficulty,
  });
}

export function getLearningEvents() {
  return events().filter(item => item && typeof item === 'object');
}
