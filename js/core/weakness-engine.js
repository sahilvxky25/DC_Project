import { P } from './storage.js';
import { getLearningEvents, normaliseTopicId } from './learning-analytics.js';
import { DC } from './state.js';
import { TOPIC_CATALOG, getTopicModuleId } from './topic-catalog.js';

const DAY = 24 * 60 * 60 * 1000;
const MIN_ATTEMPTS = 5;
const HIGH_PRIORITY_MIN_ATTEMPTS = 8;
const TITLES = {
  crc: 'CRC', hamming: 'Hamming Code', subnetting: 'Subnetting', routing: 'Routing',
  tcp: 'TCP', dns: 'DNS', framing: 'Framing', errors: 'Error Detection',
  arq: 'Reliable Transfer (ARQ)', ip: 'IP Networking', tls: 'TLS',
  encoding: 'Encoding', http: 'HTTP',
};
const titleFor = (id, rows) => TOPIC_CATALOG[id]?.title
  || rows.find(x => x.topicTitle)?.topicTitle
  || TITLES[id] || DC.mods.find(m => m.id === id)?.title
  || id.split('-').map(x => x.charAt(0).toUpperCase() + x.slice(1)).join(' ');

function matchesMistakeEvent(event, mistake) {
  if (event.type !== 'quiz' || !event.questionId) return false;
  const key = String(mistake.key || '');
  const question = String(mistake.question || '');
  return event.questionId === key
    || (question && (event.questionId.endsWith('::' + question)
      || event.questionId.endsWith('::daily::' + question)));
}

export function analyseWeaknesses(now = Date.now()) {
  const source = getLearningEvents();
  const mistakes = Array.isArray(P.notes?.mistakes) ? P.notes.mistakes : [];
  const buckets = new Map();
  const get = (id, title) => {
    const key = normaliseTopicId(id);
    if (!buckets.has(key)) buckets.set(key, {
      topicId: key, topicTitle: title || TITLES[key] || key,
      quiz: [], challenges: [], practical: [], revisions: [],
    });
    const item = buckets.get(key);
    if (title && (!item.topicTitle || item.topicTitle === key)) item.topicTitle = title;
    return item;
  };

  source.forEach(event => {
    const bucket = get(event.topicId || event.moduleId, event.topicTitle);
    if (event.type === 'quiz') bucket.quiz.push(event);
    if (event.type === 'challenge') bucket.challenges.push(event);
    if (event.type === 'practical') bucket.practical.push(event);
    if (event.type === 'revision') bucket.revisions.push(event);
  });

  // Mistake Notebook is a compatibility fallback for older records that predate analytics.
  // It must never add a second failed attempt when its quiz event is already present.
  mistakes.forEach(item => {
    if (source.some(event => matchesMistakeEvent(event, item))) return;
    const bucket = get(item.moduleId || 'general', item.moduleTitle);
    const attempts = Math.max(1, Math.min(20, Number(item.attempts) || 1));
    for (let i = 0; i < attempts; i++) {
      bucket.quiz.push({
        correct: false,
        timestamp: Number(item.lastSeen) || Number(item.firstSeen) || now,
        questionId: item.key || '',
      });
    }
  });

  return [...buckets.values()].map(bucket => {
    const quiz = bucket.quiz;
    const challenge = bucket.challenges;
    const practical = bucket.practical;
    const quizCorrect = quiz.filter(x => x.correct === true).length;
    const challengeCorrect = challenge.filter(x => x.correct === true).length;
    const practicalSuccessful = practical.filter(x =>
      x.completed === true && (x.score === undefined || Number(x.score) >= 70)).length;
    const quizAccuracy = quiz.length ? quizCorrect / quiz.length * 100 : null;
    const challengeAccuracy = challenge.length ? challengeCorrect / challenge.length * 100 : null;
    const practicalSuccess = practical.length ? practicalSuccessful / practical.length * 100 : null;
    const evidence = [quizAccuracy, challengeAccuracy, practicalSuccess].filter(x => x !== null);
    const performance = evidence.length
      ? evidence.reduce((sum, value) => sum + value, 0) / evidence.length
      : null;
    const lastActivity = [...quiz, ...challenge, ...practical, ...bucket.revisions]
      .reduce((latest, event) => Math.max(latest, Number(event.timestamp) || 0), 0);
    const lastRevision = bucket.revisions.reduce((latest, event) =>
      Math.max(latest, Number(event.timestamp) || 0), 0);
    const daysSinceRevision = lastRevision ? Math.max(0, Math.floor((now - lastRevision) / DAY)) : null;
    const revisionDue = lastRevision
      ? Math.min(100, Math.max(0, daysSinceRevision - 3) * 12.5)
      : (lastActivity ? 60 : 0);
    const attempts = quiz.length + challenge.length + practical.length;
    const weakness = performance === null || attempts < MIN_ATTEMPTS
      ? null
      : Math.round((100 - performance) * 0.85 + revisionDue * 0.15);
    const confidence = attempts >= 10 ? 'High' : attempts >= MIN_ATTEMPTS ? 'Medium'
      : attempts ? 'Low' : 'Insufficient data';
    const module = DC.mods.find(m => m.id === bucket.topicId
      || m.id === bucket.topicId.replace(/-and-/g, '-'));
    const moduleId = module?.id || getTopicModuleId(bucket.topicId);
    const priority = weakness === null ? 'Not enough data'
      : weakness >= 66 && attempts >= HIGH_PRIORITY_MIN_ATTEMPTS ? 'High priority'
      : weakness >= 46 ? 'Needs improvement'
      : weakness >= 26 ? 'Developing' : 'Strong';

    return {
      ...bucket,
      topicTitle: titleFor(bucket.topicId, [...quiz, ...challenge, ...practical]),
      quizAccuracy: quizAccuracy === null ? null : Math.round(quizAccuracy),
      quizCorrect,
      quizAttempts: quiz.length,
      challengeAccuracy: challengeAccuracy === null ? null : Math.round(challengeAccuracy),
      practicalSuccess: practicalSuccess === null ? null : Math.round(practicalSuccess),
      performance: performance === null ? null : Math.round(performance),
      weakness,
      confidence,
      attempts,
      revisionCount: bucket.revisions.length,
      daysSinceRevision,
      lastRevision,
      lastActivity,
      moduleId: moduleId || (DC.mods.some(m => m.id === bucket.topicId) ? bucket.topicId : null),
      priority,
    };
  }).sort((a, b) => {
    if (a.weakness === null) return 1;
    if (b.weakness === null) return -1;
    return b.weakness - a.weakness;
  });
}

export function getLearningOverview(rows = analyseWeaknesses()) {
  const quizAttempts = rows.reduce((sum, row) => sum + row.quizAttempts, 0);
  const quizCorrect = rows.reduce((sum, row) => sum + row.quizCorrect, 0);
  return {
    topicsAnalysed: rows.filter(row => row.weakness !== null).length,
    topicsToImprove: rows.filter(row => row.weakness !== null && row.weakness >= 46).length,
    quizAccuracy: quizAttempts ? Math.round(quizCorrect / quizAttempts * 100) : null,
    recordedAttempts: rows.reduce((sum, row) => sum + row.attempts, 0),
  };
}
