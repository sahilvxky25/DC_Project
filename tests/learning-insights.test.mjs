import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTopicId } from '../js/core/topic-catalog.js';
import {
  getActivityHeatmap, getAccuracyTrend, getWeeklyReport,
  getLearningConsistency, getSkillScores, getDependencyRecommendations, getRevisionRecommendations,
} from '../js/core/learning-insights-engine.js';

const day = 24 * 60 * 60 * 1000;
const localDate = (year, month, date, hour = 12) => new Date(year, month - 1, date, hour).getTime();

test('topic aliases merge module IDs and challenge labels into stable topic IDs', () => {
  assert.equal(resolveTopicId('subnets'), 'subnetting');
  assert.equal(resolveTopicId('Subnetting'), 'subnetting');
  assert.equal(resolveTopicId('IP'), 'ip-addressing');
  assert.equal(resolveTopicId('ARQ'), 'reliable-transfer');
  assert.equal(resolveTopicId('TCP-UDP'), 'transport-basics');
});

test('heatmap counts local calendar activity and uses bounded intensity levels', () => {
  const now = localDate(2026, 12, 13);
  const events = [
    { type: 'quiz', timestamp: now },
    { type: 'challenge', timestamp: now + 1000 },
    { type: 'revision', timestamp: now + 2000 },
    { type: 'practical', timestamp: now + 3000 },
    { type: 'quiz', timestamp: now - day },
  ];
  const heatmap = getActivityHeatmap(events, now, 3);
  assert.equal(heatmap.length, 3);
  assert.equal(heatmap[1].count, 1);
  assert.equal(heatmap[1].level, 1);
  assert.equal(heatmap[2].count, 4);
  assert.equal(heatmap[2].level, 2);
});

test('accuracy trends pool correct answers and ignore empty weeks', () => {
  const now = localDate(2026, 12, 13);
  const events = [
    { type: 'quiz', topicId: 'subnets', correct: true, timestamp: now - 9 * day },
    { type: 'quiz', topicId: 'subnets', correct: false, timestamp: now - 9 * day },
    { type: 'challenge', topicId: 'IP', correct: true, timestamp: now },
  ];
  const trend = getAccuracyTrend(events, now, 2);
  assert.equal(trend[0].attempts, 2);
  assert.equal(trend[0].accuracy, 50);
  assert.equal(trend[1].attempts, 1);
  assert.equal(trend[1].accuracy, 100);
});

test('weekly report compares real attempt counts and distinct active days', () => {
  const now = localDate(2026, 12, 13);
  const events = [
    { type: 'quiz', topicId: 'subnets', correct: true, timestamp: now - day },
    { type: 'quiz', topicId: 'subnets', correct: false, timestamp: now - day + 1000 },
    { type: 'revision', topicId: 'subnets', timestamp: now - day + 2000 },
    { type: 'quiz', topicId: 'routing', correct: true, timestamp: now - 8 * day },
  ];
  const report = getWeeklyReport(events, now);
  assert.equal(report.current.attempts, 2);
  assert.equal(report.current.accuracy, 50);
  assert.equal(report.current.activeDays, 1);
  assert.equal(report.current.revisionSessions, 1);
  assert.equal(report.previous.attempts, 1);
  assert.equal(report.accuracyChange, -50);
});

test('consistency computes current and longest streaks from unique active days', () => {
  const now = localDate(2026, 12, 13);
  const events = [
    { type: 'quiz', timestamp: now },
    { type: 'revision', timestamp: now - day },
    { type: 'challenge', timestamp: now - 2 * day },
    { type: 'practical', timestamp: now - 4 * day },
  ];
  const result = getLearningConsistency(events, now);
  assert.equal(result.currentStreak, 3);
  assert.equal(result.longestStreak, 3);
  assert.equal(result.activeDays7, 4);
});

test('skill scores stay unassessed until enough attempts exist', () => {
  const now = localDate(2026, 12, 13);
  const events = [
    { type: 'quiz', topicId: 'framing', correct: true, timestamp: now },
    { type: 'quiz', topicId: 'errors', correct: false, timestamp: now },
  ];
  const link = getSkillScores(events).find(item => item.id === 'link');
  assert.equal(link.attempts, 2);
  assert.equal(link.proficiency, null);
});

test('dependency analysis recommends weak subnetting before weak routing', () => {
  const rows = [
    { topicId: 'ip-addressing', topicTitle: 'IP Addressing', attempts: 8, performance: 80 },
    { topicId: 'subnetting', topicTitle: 'Subnetting', attempts: 8, performance: 42, moduleId: 'subnets' },
    { topicId: 'routing', topicTitle: 'Routing', attempts: 8, performance: 50, moduleId: 'routing' },
  ];
  const recommendations = getDependencyRecommendations(rows);
  assert.equal(recommendations.length, 1);
  assert.equal(recommendations[0].topicId, 'subnetting');
  assert.equal(recommendations[0].targetTopicId, 'routing');
});


test('revision intervals shorten when performance is weak', () => {
  const now = localDate(2026, 12, 13);
  const due = getRevisionRecommendations([
    { topicId: 'subnetting', topicTitle: 'Subnetting', attempts: 8, performance: 42, lastActivity: now - 2 * day, lastRevision: 0, moduleId: 'subnets' },
    { topicId: 'routing', topicTitle: 'Routing', attempts: 8, performance: 90, lastActivity: now - 2 * day, lastRevision: 0, moduleId: 'routing' },
  ], now);
  assert.equal(due.length, 1);
  assert.equal(due[0].topicId, 'subnetting');
  assert.equal(due[0].intervalDays, 1);
  assert.equal(due[0].due, true);
});
