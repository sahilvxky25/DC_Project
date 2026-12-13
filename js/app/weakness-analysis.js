import { analyseWeaknesses, getLearningOverview } from '../core/weakness-engine.js';
import { getLearningEvents } from '../core/learning-analytics.js';
import {
  getActivityHeatmap, getAccuracyTrend, getWeeklyReport, getLearningConsistency,
  getSkillScores, getDependencyRecommendations, getRevisionRecommendations, getLearningPaths,
} from '../core/learning-insights-engine.js';
import { $, esc } from '../core/utils.js';

const pct = value => value === null || value === undefined ? '—' : value + '%';
const safeModuleLink = id => id
  ? '<a class="wa-link" href="#/m/' + encodeURIComponent(id) + '">Open lesson →</a>'
  : '<span class="wa-muted">Related lesson not mapped yet</span>';

function radarMarkup(skills) {
  const ready = skills.filter(skill => skill.proficiency !== null);
  const legend = skills.map(skill =>
    '<li><span>' + esc(skill.title) + '</span><b>' + (skill.proficiency === null ? 'Not assessed' : skill.proficiency + '%') + '</b><small>' + skill.attempts + ' attempts</small></li>'
  ).join('');
  if (ready.length < 3) {
    return '<div class="wa-chart-empty">Complete at least three scored attempts in more skill areas to unlock the radar chart. Unassessed areas are intentionally left blank rather than shown as zero.</div><ul class="wa-skill-legend">' + legend + '</ul>';
  }

  const cx = 160, cy = 132, radius = 88;
  const point = (value, index, total) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index / total);
    return [cx + Math.cos(angle) * radius * value / 100, cy + Math.sin(angle) * radius * value / 100];
  };
  const rings = [25, 50, 75, 100].map(value => {
    const points = ready.map((skill, index) => {
      const p = point(value, index, ready.length);
      return p[0].toFixed(1) + ',' + p[1].toFixed(1);
    }).join(' ');
    return '<polygon points="' + points + '" class="wa-radar-ring"></polygon>';
  }).join('');
  const axes = ready.map((skill, index) => {
    const p = point(100, index, ready.length);
    return '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '" class="wa-radar-axis"></line>';
  }).join('');
  const values = ready.map((skill, index) => {
    const p = point(skill.proficiency, index, ready.length);
    return p[0].toFixed(1) + ',' + p[1].toFixed(1);
  }).join(' ');
  const dots = ready.map((skill, index) => {
    const p = point(skill.proficiency, index, ready.length);
    return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4" class="wa-radar-dot"><title>' + esc(skill.title) + ': ' + skill.proficiency + '%</title></circle>';
  }).join('');
  return '<svg class="wa-radar-svg" viewBox="0 0 320 264" role="img" aria-label="Skill proficiency radar chart">' +
    '<g>' + rings + axes + '<polygon points="' + values + '" class="wa-radar-area"></polygon>' + dots + '</g></svg>' +
    '<ul class="wa-skill-legend">' + legend + '</ul>';
}

function trendMarkup(trend) {
  const ready = trend.filter(row => row.accuracy !== null);
  if (!ready.length) return '<div class="wa-chart-empty">Accuracy trends will appear after quiz, challenge or practical results are recorded.</div>';
  const width = 700, left = 42, top = 16, chartHeight = 132, plotWidth = 620;
  const y = value => top + ((100 - value) / 100) * chartHeight;
  const grid = [0, 50, 100].map(value =>
    '<line x1="' + left + '" y1="' + y(value) + '" x2="' + (left + plotWidth) + '" y2="' + y(value) + '" class="wa-chart-grid"></line>' +
    '<text x="30" y="' + (y(value) + 4) + '" class="wa-chart-label" text-anchor="end">' + value + '</text>'
  ).join('');
  const coords = ready.map(row => {
    const index = trend.indexOf(row);
    const x = left + (trend.length === 1 ? plotWidth / 2 : index / (trend.length - 1) * plotWidth);
    return { x, y: y(row.accuracy), row };
  });
  const line = coords.map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join(' ');
  const dots = coords.map(p =>
    '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="4" class="wa-trend-dot"><title>Week of ' + esc(p.row.label) + ': ' + p.row.accuracy + '% from ' + p.row.attempts + ' attempts</title></circle>'
  ).join('');
  const labels = trend.map((row, index) => {
    if (index % 2 !== 0 && index !== trend.length - 1) return '';
    const x = left + (trend.length === 1 ? plotWidth / 2 : index / (trend.length - 1) * plotWidth);
    return '<text x="' + x.toFixed(1) + '" y="176" class="wa-chart-label" text-anchor="middle">' + esc(row.label) + '</text>';
  }).join('');
  return '<svg class="wa-trend-svg" viewBox="0 0 ' + width + ' 190" role="img" aria-label="Weekly accuracy trend">' +
    grid + '<polyline points="' + line + '" class="wa-trend-line"></polyline>' + dots + labels + '</svg>';
}

function heatmapMarkup(cells) {
  const squares = cells.map(cell => {
    const date = cell.date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    const label = date + ': ' + cell.count + ' recorded learning actions';
    return '<span class="wa-heat-cell level-' + cell.level + '" title="' + esc(label) + '" aria-label="' + esc(label) + '"></span>';
  }).join('');
  return '<div class="wa-heatmap-grid" role="group" aria-label="Last 12 weeks of recorded learning activity">' + squares + '</div>' +
    '<div class="wa-heatmap-legend"><span>Less</span><i class="level-0"></i><i class="level-1"></i><i class="level-2"></i><i class="level-3"></i><i class="level-4"></i><span>More</span></div>' +
    '<p class="wa-muted wa-small-note">Each square counts recorded quiz answers, challenges, practical attempts and revision check-ins. It represents activity, not time spent.</p>';
}

function dependencyPaths(rows) {
  const byId = new Map(rows.map(row => [row.topicId, row]));
  return getLearningPaths().map((path, pathIndex) => {
    const nodes = path.map(topic => {
      const row = byId.get(topic.id);
      const enough = row && row.attempts >= 3 && row.performance !== null;
      const score = enough ? row.performance : null;
      const state = !enough ? 'unknown' : score < 50 ? 'weak' : score < 70 ? 'developing' : 'strong';
      const label = !enough ? 'Insufficient data' : score + '% proficiency';
      return '<span class="wa-graph-node ' + state + '"><b>' + esc(topic.title) + '</b><small>' + label + '</small>' +
        (row && row.moduleId ? '<a href="#/m/' + encodeURIComponent(row.moduleId) + '">Practise ↗</a>' : '') + '</span>';
    });
    return '<div class="wa-graph-path" aria-label="Learning dependency path ' + (pathIndex + 1) + '">' +
      nodes.join('<span class="wa-graph-arrow" aria-hidden="true">→</span>') + '</div>';
  }).join('');
}

function weeklyMarkup(report) {
  const delta = value => value === null ? 'No prior comparison' : (value > 0 ? '+' : '') + value + ' pp vs previous week';
  const attemptsDelta = report.attemptsChange > 0 ? '+' + report.attemptsChange : String(report.attemptsChange);
  const daysDelta = report.activeDaysChange > 0 ? '+' + report.activeDaysChange : String(report.activeDaysChange);
  return '<div class="wa-report-grid">' +
    '<article><span>Scored attempts</span><strong>' + report.current.attempts + '</strong><small>' + attemptsDelta + ' vs previous week</small></article>' +
    '<article><span>Quiz and practical accuracy</span><strong>' + pct(report.current.accuracy) + '</strong><small>' + esc(delta(report.accuracyChange)) + '</small></article>' +
    '<article><span>Active learning days</span><strong>' + report.current.activeDays + '/7</strong><small>' + daysDelta + ' vs previous week</small></article>' +
    '<article><span>Topics practised</span><strong>' + report.current.topicsPractised + '</strong><small>' + report.current.revisionSessions + ' revision check-ins</small></article>' +
    '</div><p class="wa-muted wa-small-note">Approximate question-response time: ' + report.current.activeMinutes + ' minutes. This measures time from displaying a question until an answer or skip; it is not a measure of lesson-reading time.</p>';
}

export function renderWeaknessAnalysis(root) {
  const events = getLearningEvents();
  const rows = analyseWeaknesses();
  const overview = getLearningOverview(rows);
  const top = rows.filter(row => row.weakness !== null).slice(0, 3);
  const skills = getSkillScores(events);
  const heatmap = getActivityHeatmap(events, Date.now(), 84);
  const trend = getAccuracyTrend(events, Date.now(), 12);
  const weekly = getWeeklyReport(events);
  const consistency = getLearningConsistency(events);
  const dependencies = getDependencyRecommendations(rows);
  const revisions = getRevisionRecommendations(rows).slice(0, 5);

  const focus = top.length
    ? '<div class="wa-focus-grid">' + top.map((row, index) =>
      '<article class="wa-focus"><span class="wa-rank">0' + (index + 1) + '</span><h3>' + esc(row.topicTitle) + '</h3>' +
      '<p>' + esc(row.priority) + ' · ' + row.attempts + ' recorded attempts</p>' + safeModuleLink(row.moduleId) + '</article>'
    ).join('') + '</div>'
    : '<div class="wa-empty"><h3>More learning evidence is needed</h3><p>Complete module quizzes, Challenges and Checks, or practical tasks. Topics need five scored attempts before receiving a weakness priority.</p><a href="#/contents">Explore learning modules →</a></div>';

  const dependencyMarkup = dependencies.length
    ? '<div class="wa-dependency-list">' + dependencies.map(item =>
      '<article class="wa-dependency-card"><span class="wa-kicker">FOUNDATION FIRST</span><h3>' + esc(item.topicTitle) + ' → ' + esc(item.targetTitle) + '</h3>' +
      '<p>' + esc(item.message) + '</p><small>' + item.performance + '% estimated proficiency · ' + item.attempts + ' attempts</small>' +
      safeModuleLink(item.moduleId) + '</article>'
    ).join('') + '</div>'
    : '<div class="wa-chart-empty">No weak prerequisite relationship is supported by the current evidence. As more topics reach at least three attempts, this section will identify foundations worth revisiting.</div>';

  const revisionMarkup = revisions.length
    ? '<div class="wa-revision-list">' + revisions.map(item =>
      '<article><div><b>' + esc(item.topicTitle) + '</b><small>' + (item.due ? 'Due now' : 'Due tomorrow') +
      ' · suggested interval ' + item.intervalDays + ' days</small></div>' + safeModuleLink(item.moduleId) + '</article>'
    ).join('') + '</div>'
    : '<div class="wa-chart-empty">No revision is due in the next 24 hours. Keep practising and BitSecure will schedule a review from your latest activity.</div>';

  const topicBreakdown = rows.length
    ? '<div class="wa-topic-list">' + rows.map(row =>
      '<article class="wa-topic"><div class="wa-topic-title"><div><h3>' + esc(row.topicTitle) + '</h3><small>' + row.attempts + ' scored attempts · ' + esc(row.confidence) + ' confidence</small></div>' +
      '<span class="wa-priority ' + (row.weakness === null ? 'muted' : row.priority === 'High priority' ? 'high' : row.weakness >= 46 ? 'medium' : 'good') + '">' + esc(row.priority) + '</span></div>' +
      (row.weakness === null
        ? '<p class="wa-muted">Not enough scored activity yet. At least five quiz, challenge or practical attempts are needed before this topic is assessed.</p>'
        : '<div class="wa-score"><span>Estimated weakness</span><b>' + row.weakness + '/100</b></div><div class="wa-bar"><i style="width:' + Math.max(0, Math.min(100, row.weakness)) + '%"></i></div>') +
      '<div class="wa-breakdown"><span>Quiz accuracy <b>' + pct(row.quizAccuracy) + '</b></span><span>Challenge accuracy <b>' + pct(row.challengeAccuracy) + '</b></span>' +
      '<span>Practical success <b>' + pct(row.practicalSuccess) + '</b></span><span>Revision sessions <b>' + row.revisionCount + '</b></span></div>' +
      safeModuleLink(row.moduleId) + '</article>'
    ).join('') + '</div>'
    : '<div class="wa-empty"><h3>Your insights will appear here</h3><p>Complete a quiz or challenge to start building a topic profile.</p><a href="#/contents">Explore learning modules →</a></div>';

  root.innerHTML = '<div class="wa-page">' +
    '<a class="wa-back" href="#/">← Back to dashboard</a>' +
    '<header class="wa-hero"><span class="wa-kicker">PERSONALIZED LEARNING ANALYTICS</span><h1>My Learning Insights</h1>' +
    '<p>Understand what you know, track your learning habits, and find the concepts worth strengthening next. Recommendations are based on recorded learning evidence, not guesses.</p></header>' +
    '<section class="wa-metrics" aria-label="Learning overview">' +
      '<article><span>Topics analysed</span><strong>' + overview.topicsAnalysed + '</strong></article>' +
      '<article><span>Overall quiz accuracy</span><strong>' + pct(overview.quizAccuracy) + '</strong></article>' +
      '<article><span>Active days · 7 days</span><strong>' + consistency.activeDays7 + '/7</strong></article>' +
      '<article><span>Current learning streak</span><strong>' + consistency.currentStreak + ' days</strong></article>' +
    '</section>' +
    '<section class="wa-section"><div class="wa-section-head"><div><span class="wa-kicker">YOUR LAST SEVEN DAYS</span><h2>Weekly learning report</h2><p>Current rolling seven-day period compared with the preceding seven days.</p></div></div>' + weeklyMarkup(weekly) + '</section>' +
    '<div class="wa-analytics-grid">' +
      '<section class="wa-panel"><div class="wa-section-head"><div><span class="wa-kicker">PROFICIENCY</span><h2>Skill radar</h2><p>Scores combine recorded quiz, challenge and practical results. A skill needs three attempts before it is plotted.</p></div></div>' +
      radarMarkup(skills) + '</section>' +
      '<section class="wa-panel"><div class="wa-section-head"><div><span class="wa-kicker">STUDY HABITS</span><h2>Learning consistency</h2><p>Recorded learning actions across the last 12 weeks.</p></div></div>' +
      '<div class="wa-consistency-stats"><article><strong>' + consistency.activeDays7 + '</strong><span>days this week</span></article><article><strong>' + consistency.activeDays30 + '</strong><span>days this month</span></article>' +
      '<article><strong>' + consistency.longestStreak + '</strong><span>longest streak</span></article><article><strong>' + consistency.averageActiveDaysPerWeek + '</strong><span>active days / week</span></article></div>' +
      '<h3 class="wa-subhead">Activity heatmap</h3>' + heatmapMarkup(heatmap) + '</section>' +
    '</div>' +
    '<section class="wa-section wa-panel"><div class="wa-section-head"><div><span class="wa-kicker">PERFORMANCE OVER TIME</span><h2>Accuracy trends</h2><p>Weekly accuracy is calculated from the total correct answers and total scored attempts in that week.</p></div></div>' +
    trendMarkup(trend) + '</section>' +
    '<section class="wa-section wa-panel"><div class="wa-section-head"><div><span class="wa-kicker">LEARN THE FOUNDATIONS</span><h2>Knowledge dependency graph</h2><p>Follow prerequisite relationships. A weak foundation can be a reason to revisit earlier material before repeating an advanced assessment.</p></div></div>' +
    '<div class="wa-graph-legend"><span class="strong">Strong · 70%+</span><span class="developing">Developing · 50–69%</span><span class="weak">Needs practice · under 50%</span><span class="unknown">Insufficient data</span></div>' +
    '<div class="wa-graph-paths">' + dependencyPaths(rows) + '</div>' + dependencyMarkup + '</section>' +
    '<section class="wa-section"><div class="wa-section-head"><div><span class="wa-kicker">NEXT ACTIONS</span><h2>Recommended focus</h2><p>Start with weak prerequisites where the event history provides enough evidence; otherwise use the topic-level priority below.</p></div></div>' + focus + '</section>' +
    '<section class="wa-section wa-panel"><div class="wa-section-head"><div><span class="wa-kicker">SPACED REVISION</span><h2>Revision recommendations</h2><p>Suggested intervals adapt to recent performance: 1, 3, 7 or 14 days.</p></div></div>' + revisionMarkup + '</section>' +
    '<section class="wa-section"><div class="wa-section-head"><div><span class="wa-kicker">DETAILED RESULTS</span><h2>Performance by topic</h2><p>Weakness is an estimate, not a grade. Lower is better. At least five scored attempts are required before a priority is assigned.</p></div></div>' + topicBreakdown + '</section>' +
    '<p class="wa-footnote">Learning activity is calculated from recorded quiz answers, challenge answers, practical attempts and revision check-ins. Timed response totals only include question-answer events that carry a duration. Skill and dependency scores remain unassessed when there is insufficient evidence. Guest activity stays on this device; signed-in progress uses the existing Firestore progress sync.</p>' +
    '</div>';
  return () => {};
}
