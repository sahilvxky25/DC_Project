import { analyseWeaknesses } from '../core/weakness-engine.js';
import { $, esc } from '../core/utils.js';

const pct = value => value === null ? '—' : value + '%';
const bar = value => value === null ? '' : '<div class="wa-bar"><i style="width:' + Math.max(0, Math.min(100, value)) + '%"></i></div>';

export function renderWeaknessAnalysis(root) {
  const rows = analyseWeaknesses();
  const measured = rows.filter(x => x.weakness !== null);
  const urgent = measured.filter(x => x.weakness >= 46);
  const avgAccuracy = measured.length
    ? Math.round(measured.reduce((sum, x) => sum + (x.quizAccuracy ?? x.challengeAccuracy ?? x.practicalSuccess ?? 0), 0) / measured.length)
    : null;
  const top = measured.slice(0, 3);
  root.innerHTML = '<div class="wa-page">' +
    '<a class="wa-back" href="#/">← Back to dashboard</a>' +
    '<header class="wa-hero"><span class="wa-kicker">PERSONALIZED LEARNING</span><h1>My Learning Insights</h1><p>See which topics are going well, where more practice may help, and when to revisit a lesson. Your results are based on recorded activity on this account or device.</p></header>' +
    '<section class="wa-metrics" aria-label="Learning overview">' +
      '<article><span>Topics analysed</span><strong>' + measured.length + '</strong></article>' +
      '<article><span>Topics to improve</span><strong>' + urgent.length + '</strong></article>' +
      '<article><span>Average quiz accuracy</span><strong>' + pct(avgAccuracy) + '</strong></article>' +
      '<article><span>Recorded attempts</span><strong>' + measured.reduce((sum,x)=>sum+x.attempts,0) + '</strong></article>' +
    '</section>' +
    (top.length ? '<section class="wa-section"><div class="wa-section-head"><div><span class="wa-kicker">YOUR NEXT STEPS</span><h2>Recommended focus</h2></div></div><div class="wa-focus-grid">' +
      top.map((x,i)=>'<article class="wa-focus"><span class="wa-rank">0'+(i+1)+'</span><h3>'+esc(x.topicTitle)+'</h3><p>'+esc(x.priority)+' · '+x.attempts+' recorded attempts</p>'+(x.moduleId?'<a href="#/m/'+encodeURIComponent(x.moduleId)+'">Open lesson →</a>':'<span>Try related lessons and checks</span>')+'</article>').join('') +
    '</div></section>' : '') +
    '<section class="wa-section"><div class="wa-section-head"><div><span class="wa-kicker">TOPIC BREAKDOWN</span><h2>Performance by topic</h2><p>Weakness is an estimate, not a grade. Lower is better. Topics with limited evidence are not ranked.</p></div></div>' +
    (rows.length ? '<div class="wa-topic-list">'+rows.map(x=>'<article class="wa-topic"><div class="wa-topic-title"><div><h3>'+esc(x.topicTitle)+'</h3><small>'+x.attempts+' attempts · '+esc(x.confidence)+' confidence</small></div><span class="wa-priority '+(x.weakness===null?'muted':x.weakness>=66?'high':x.weakness>=46?'medium':'good')+'">'+esc(x.priority)+'</span></div>' +
      (x.weakness===null?'<p class="wa-muted">Not enough scored activity yet. Complete a quiz or challenge to build this insight.</p>':'<div class="wa-score"><span>Estimated weakness</span><b>'+x.weakness+'/100</b></div>'+bar(x.weakness))+
      '<div class="wa-breakdown"><span>Quiz accuracy <b>'+pct(x.quizAccuracy)+'</b></span><span>Challenge accuracy <b>'+pct(x.challengeAccuracy)+'</b></span><span>Practical success <b>'+pct(x.practicalSuccess)+'</b></span><span>Revision sessions <b>'+x.revisionCount+'</b></span></div>'+
      (x.moduleId?'<a class="wa-link" href="#/m/'+encodeURIComponent(x.moduleId)+'">Revisit lesson →</a>':'')+'</article>').join('')+'</div>' :
      '<div class="wa-empty"><h3>Your insights will appear here</h3><p>Complete module quizzes or Challenges and Checks. BitSecure will record correct and incorrect answers to build your topic analysis.</p><a href="#/contents">Explore learning modules →</a></div>') +
    '</section><p class="wa-footnote">Analysis is generated from quiz answers, challenge results, practical attempts when recorded, and explicit revision check-ins. It is not an AI diagnosis. Guest activity stays on this device; signed-in progress uses your existing Firestore sync.</p></div>';
  return () => {};
}
