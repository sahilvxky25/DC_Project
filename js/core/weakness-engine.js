import { P } from './storage.js';
import { getLearningEvents, normaliseTopicId } from './learning-analytics.js';
import { DC } from './state.js';

const DAY = 24 * 60 * 60 * 1000;
const TITLES = {
  crc: 'CRC', hamming: 'Hamming Code', subnetting: 'Subnetting', routing: 'Routing',
  tcp: 'TCP', dns: 'DNS', framing: 'Framing', errors: 'Error Detection',
  arq: 'Reliable Transfer (ARQ)', ip: 'IP Networking', tls: 'TLS',
  encoding: 'Encoding', http: 'HTTP',
};
const titleFor = (id, rows) => rows.find(x => x.topicTitle)?.topicTitle
  || TITLES[id] || DC.mods.find(m => m.id === id)?.title
  || id.split('-').map(x => x.charAt(0).toUpperCase() + x.slice(1)).join(' ');

export function analyseWeaknesses(now = Date.now()) {
  const source = getLearningEvents();
  const mistakes = Array.isArray(P.notes?.mistakes) ? P.notes.mistakes : [];
  const buckets = new Map();
  const get = (id, title) => {
    const key = normaliseTopicId(id);
    if (!buckets.has(key)) buckets.set(key, {
      topicId: key, topicTitle: title || TITLES[key] || key, quiz: [], challenges: [], practical: [], revisions: [],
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
  mistakes.forEach(item => {
    const bucket = get(item.moduleId || 'general', item.moduleTitle);
    if (!bucket.quiz.some(event => event.questionId === item.key)) {
      bucket.quiz.push({ correct: false, timestamp: Number(item.lastSeen) || Number(item.firstSeen) || now, questionId: item.key });
    }
  });

  return [...buckets.values()].map(bucket => {
    const quiz = bucket.quiz;
    const challenge = bucket.challenges;
    const practical = bucket.practical;
    const quizAccuracy = quiz.length ? quiz.filter(x => x.correct).length / quiz.length * 100 : null;
    const challengeAccuracy = challenge.length ? challenge.filter(x => x.correct).length / challenge.length * 100 : null;
    
    const practicalSuccess = practical.length
      ? practical.filter(x => x.completed && (x.score === undefined || Number(x.score) >= 70)).length / practical.length * 100
      : null;
    const evidence = [quizAccuracy, challengeAccuracy, practicalSuccess].filter(x => x !== null);
    const performance = evidence.length
      ? evidence.reduce((sum, value) => sum + value, 0) / evidence.length
      : null;
    const lastActivity = [...quiz, ...challenge, ...practical, ...bucket.revisions]
      .reduce((latest, event) => Math.max(latest, Number(event.timestamp) || 0), 0);
    const lastRevision = bucket.revisions.reduce((latest, event) => Math.max(latest, Number(event.timestamp) || 0), 0);
    const daysSinceRevision = lastRevision ? Math.floor((now - lastRevision) / DAY) : null;
    const revisionDue = lastRevision ? Math.min(100, Math.max(0, daysSinceRevision - 3) * 12.5) : (lastActivity ? 60 : 0);
    const count = quiz.length + challenge.length + practical.length;
    // Avoid strong conclusions from one or two answers; show the evidence first.
    const weakness = performance === null || count < 3 ? null : Math.round((100 - performance) * 0.85 + revisionDue * 0.15);
    const confidence = count >= 10 ? 'High' : count >= 4 ? 'Medium' : count ? 'Low' : 'Insufficient data';
    const module = DC.mods.find(m => m.id === bucket.topicId || m.id === bucket.topicId.replace(/-and-/g, '-'));
    return {
      ...bucket,
      topicTitle: titleFor(bucket.topicId, [...quiz, ...challenge, ...practical]),
      quizAccuracy: quizAccuracy === null ? null : Math.round(quizAccuracy),
      challengeAccuracy: challengeAccuracy === null ? null : Math.round(challengeAccuracy),
      practicalSuccess: practicalSuccess === null ? null : Math.round(practicalSuccess),
      weakness,
      confidence,
      attempts: count,
      revisionCount: bucket.revisions.length,
      daysSinceRevision,
      lastActivity,
      moduleId: module?.id || (DC.mods.some(m => m.id === bucket.topicId) ? bucket.topicId : null),
      priority: weakness === null ? 'Not enough data' : weakness >= 66 ? 'High priority' : weakness >= 46 ? 'Needs improvement' : weakness >= 26 ? 'Developing' : 'Strong',
    };
  }).sort((a, b) => {
    if (a.weakness === null) return 1;
    if (b.weakness === null) return -1;
    return b.weakness - a.weakness;
  });
}
