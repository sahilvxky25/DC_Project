/**
 * Pure Learning Insights calculations. Functions accept event arrays so they can be tested
 * without Firebase or browser storage.
 */
import { LEARNING_PATHS, SKILL_GROUPS, TOPIC_CATALOG, resolveTopicId } from './topic-catalog.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE_TYPES = new Set(['quiz', 'challenge', 'practical', 'revision']);
const ASSESSMENT_TYPES = new Set(['quiz', 'challenge', 'practical']);

function validEvents(source) {
  return (Array.isArray(source) ? source : []).filter(event =>
    event && ACTIVE_TYPES.has(event.type) && Number.isFinite(Number(event.timestamp)));
}
function localKey(timestamp) {
  const date = new Date(Number(timestamp));
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}
function dateAtMidnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
function weekStart(date) {
  const result = dateAtMidnight(date);
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7));
  return result;
}
function assessmentScore(event) {
  if (event.type === 'practical') {
    if (Number.isFinite(Number(event.score)) && event.score !== null && event.score !== '') {
      return Math.max(0, Math.min(100, Number(event.score)));
    }
    return event.completed === true ? 100 : 0;
  }
  return typeof event.correct === 'boolean' ? (event.correct ? 100 : 0) : null;
}
function isAssessment(event) {
  return ASSESSMENT_TYPES.has(event.type) && assessmentScore(event) !== null;
}
function summarize(events) {
  const attempts = events.filter(isAssessment);
  const total = attempts.reduce((sum, event) => sum + assessmentScore(event), 0);
  return { attempts: attempts.length, accuracy: attempts.length ? Math.round(total / attempts.length) : null };
}

/** Last N local-calendar days, including today; level 0 means no activity. */
export function getActivityHeatmap(source, now = Date.now(), days = 84) {
  const counts = new Map();
  validEvents(source).forEach(event => {
    const key = localKey(event.timestamp);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const span = Math.max(1, days);
  const today = dateAtMidnight(new Date(now));
  return Array.from({ length: span }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (span - 1 - index));
    const dateKey = localKey(date.getTime());
    const count = counts.get(dateKey) || 0;
    return { dateKey, date, count, level: count === 0 ? 0 : count <= 2 ? 1 : count <= 5 ? 2 : count <= 9 ? 3 : 4 };
  });
}

/** Weekly accuracy pools actual correct/attempt counts; it never averages weekly percentages. */
export function getAccuracyTrend(source, now = Date.now(), weeks = 12) {
  const rows = validEvents(source).filter(isAssessment);
  const span = Math.max(1, weeks);
  const currentStart = weekStart(new Date(now));
  return Array.from({ length: span }, (_, index) => {
    const start = new Date(currentStart);
    start.setDate(start.getDate() - (span - 1 - index) * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const bucket = rows.filter(event => Number(event.timestamp) >= start.getTime() && Number(event.timestamp) < end.getTime());
    const summary = summarize(bucket);
    return { start: start.getTime(), end: end.getTime(), label: (start.getMonth() + 1) + '/' + start.getDate(), attempts: summary.attempts, accuracy: summary.accuracy };
  });
}

/** Compare rolling seven-day periods, with null accuracy when a period has no scored evidence. */
export function getWeeklyReport(source, now = Date.now()) {
  const rows = validEvents(source);
  const currentStart = now - 7 * DAY_MS;
  const previousStart = now - 14 * DAY_MS;
  const current = rows.filter(event => Number(event.timestamp) >= currentStart && Number(event.timestamp) <= now);
  const previous = rows.filter(event => Number(event.timestamp) >= previousStart && Number(event.timestamp) < currentStart);
  const metrics = events => {
    const scored = summarize(events);
    return {
      ...scored,
      activeDays: new Set(events.map(event => localKey(event.timestamp))).size,
      topicsPractised: new Set(events.filter(isAssessment).map(event => resolveTopicId(event.topicId || event.moduleId, event.moduleId))).size,
      revisionSessions: events.filter(event => event.type === 'revision').length,
      practicalAttempts: events.filter(event => event.type === 'practical').length,
      activeMinutes: Math.round(events.reduce((sum, event) => sum + (Number(event.durationMs) || 0), 0) / 60000),
    };
  };
  const thisWeek = metrics(current);
  const lastWeek = metrics(previous);
  return {
    current: thisWeek, previous: lastWeek,
    accuracyChange: thisWeek.accuracy === null || lastWeek.accuracy === null ? null : thisWeek.accuracy - lastWeek.accuracy,
    attemptsChange: thisWeek.attempts - lastWeek.attempts,
    activeDaysChange: thisWeek.activeDays - lastWeek.activeDays,
  };
}

export function getLearningConsistency(source, now = Date.now()) {
  const activeDays = new Set(validEvents(source).map(event => localKey(event.timestamp)));
  const today = dateAtMidnight(new Date(now));
  const todayKey = localKey(today.getTime());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayKey = localKey(yesterday.getTime());
  let cursor = new Date(today);
  if (!activeDays.has(todayKey) && activeDays.has(yesterdayKey)) cursor = yesterday;
  let currentStreak = 0;
  while (activeDays.has(localKey(cursor.getTime()))) {
    currentStreak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  const sorted = [...activeDays].sort();
  let longestStreak = 0, run = 0, previous = null;
  sorted.forEach(key => {
    const parts = key.split('-').map(Number);
    const date = new Date(parts[0], parts[1] - 1, parts[2]);
    if (previous) run = (date.getTime() - previous.getTime()) / DAY_MS === 1 ? run + 1 : 1;
    else run = 1;
    longestStreak = Math.max(longestStreak, run);
    previous = date;
  });

  const countDays = days => {
    const start = new Date(today);
    start.setDate(start.getDate() - days + 1);
    const from = localKey(start.getTime());
    return [...activeDays].filter(key => key >= from && key <= todayKey).length;
  };
  const activeDays7 = countDays(7);
  const activeDays30 = countDays(30);
  return {
    activeDays7, activeDays30, currentStreak, longestStreak,
    averageActiveDaysPerWeek: Math.round((countDays(28) / 4) * 10) / 10,
  };
}

/** Radar proficiency is pooled across scored attempts in each skill group. */
export function getSkillScores(source, minimumAttempts = 3) {
  const rows = validEvents(source).filter(isAssessment);
  return SKILL_GROUPS.map(group => {
    const topics = new Set(group.topics);
    const attempts = rows.filter(event => topics.has(resolveTopicId(event.topicId || event.moduleId, event.moduleId)));
    const summary = summarize(attempts);
    return {
      id: group.id, title: group.title, topics: group.topics,
      attempts: summary.attempts,
      proficiency: summary.attempts >= minimumAttempts ? summary.accuracy : null,
    };
  });
}

function rowPerformance(row) {
  if (Number.isFinite(Number(row?.performance)) && row.performance !== null) return Number(row.performance);
  if (Number.isFinite(Number(row?.weakness)) && row.weakness !== null) return 100 - Number(row.weakness);
  return null;
}

/** Recommend a weak prerequisite before adding more questions on the dependent topic. */
export function getDependencyRecommendations(rows, options = {}) {
  const minTargetAttempts = options.minTargetAttempts || 5;
  const minPrerequisiteAttempts = options.minPrerequisiteAttempts || 3;
  const threshold = options.threshold || 65;
  const byId = new Map((rows || []).map(row => [resolveTopicId(row.topicId), row]));
  const recommendations = [];
  (rows || []).forEach(target => {
    const score = rowPerformance(target);
    if (score === null || score >= threshold || (Number(target.attempts) || 0) < minTargetAttempts) return;
    const topic = TOPIC_CATALOG[resolveTopicId(target.topicId)];
    if (!topic) return;
    const weakPrerequisites = (topic.prerequisites || []).map(id => byId.get(id)).filter(Boolean)
      .filter(row => (Number(row.attempts) || 0) >= minPrerequisiteAttempts
        && rowPerformance(row) !== null && rowPerformance(row) < threshold)
      .sort((a, b) => rowPerformance(a) - rowPerformance(b));
    if (weakPrerequisites.length) {
      const prerequisite = weakPrerequisites[0];
      recommendations.push({
        type: 'dependency', topicId: prerequisite.topicId, topicTitle: prerequisite.topicTitle,
        targetTopicId: target.topicId, targetTitle: target.topicTitle,
        moduleId: prerequisite.moduleId || TOPIC_CATALOG[prerequisite.topicId]?.modules?.[0] || null,
        performance: rowPerformance(prerequisite), attempts: Number(prerequisite.attempts) || 0,
        message: prerequisite.topicTitle + ' may be affecting your ' + target.topicTitle + ' results. Strengthen the foundation, then try the advanced topic again.',
      });
    }
  });
  const unique = new Map();
  recommendations.forEach(item => {
    const old = unique.get(item.topicId);
    if (!old || item.performance < old.performance) unique.set(item.topicId, item);
  });
  return [...unique.values()].sort((a, b) => a.performance - b.performance);
}

/** Simple spaced-revision schedule adapted to demonstrated performance. */
export function getRevisionRecommendations(rows, now = Date.now()) {
  return (rows || []).filter(row => (Number(row.attempts) || 0) > 0 && Number(row.lastActivity) > 0)
    .map(row => {
      const performance = rowPerformance(row);
      const intervalDays = performance === null ? 3 : performance < 50 ? 1 : performance < 70 ? 3 : performance < 85 ? 7 : 14;
      const baseline = Math.max(Number(row.lastActivity) || 0, Number(row.lastRevision) || 0);
      const dueAt = baseline + intervalDays * DAY_MS;
      return {
        topicId: row.topicId, topicTitle: row.topicTitle, moduleId: row.moduleId,
        performance, intervalDays, dueAt, daysOverdue: Math.max(0, Math.floor((now - dueAt) / DAY_MS)),
        due: dueAt <= now,
      };
    })
    .filter(row => row.due || row.dueAt - now <= DAY_MS)
    .sort((a, b) => a.dueAt - b.dueAt);
}

export function getLearningPaths() {
  return LEARNING_PATHS.map(path => path.map(id => TOPIC_CATALOG[id]));
}
