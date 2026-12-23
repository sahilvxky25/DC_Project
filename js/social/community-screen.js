/** Community screens: username discovery, signed-in public profiles and follow lists. */
import { auth } from '../auth/firebase-client.js';
import { $, esc } from '../core/utils.js';
import {
  getFollowCounts, getFollowingActivity, getPublicProfile, getRelationshipList, isFollowing,
  publishMyPublicProfile, searchLearners, setFollowing
} from './social-service.js';

const profileCard = (profile, currentUid, following = false) => `
  <article class="social-user-card">
    <div class="social-avatar" aria-hidden="true">${esc((profile.fullName || profile.username || 'B').slice(0, 1).toUpperCase())}</div>
    <div class="social-user-copy"><a class="social-user-name" href="#/user/${encodeURIComponent(profile.username)}">${esc(profile.fullName || profile.username)}</a><span>@${esc(profile.username)}</span><small>Lv ${Number(profile.level) || 1} · ${Number(profile.xp) || 0} XP</small></div>
    ${profile.uid === currentUid ? '<span class="social-you">You</span>' : `<button class="btn ghost sm social-follow-btn" type="button" data-follow-uid="${esc(profile.uid)}" data-following="${following ? 'true' : 'false'}">${following ? 'Following' : 'Follow'}</button>`}
  </article>`;

function locked(root) {
  root.innerHTML = `<section class="social-page"><div class="social-hero"><span class="info-kicker">BITSECURE COMMUNITY</span><h1>Learn together<span>.</span></h1><p class="info-lead">Find learners, follow their progress and share your learning milestones.</p></div><div class="social-lock"><span aria-hidden="true">🔒</span><h2>Community is for signed-in learners</h2><p>Sign in with a verified BitSecure account to search usernames, view learner profiles and follow other learners. Guest access is disabled.</p><button class="btn" id="social-signin" type="button">Open sign-in</button></div></section>`;
  $('#social-signin', root)?.addEventListener('click', () => document.getElementById('profileSignInBtn')?.click());
  return () => {};
}

export function renderCommunity(root, mode = 'discover', username = '') {
  if (!auth.currentUser?.emailVerified) return locked(root);
  let disposed = false;
  let searchTimer = null;
  let activeMode = ['activity', 'followers', 'following'].includes(mode) ? mode : 'discover';
  const uid = auth.currentUser.uid;
  root.innerHTML = `
    <section class="social-page">
      <header class="social-hero"><span class="info-kicker">BITSECURE COMMUNITY</span><h1>Learn together<span>.</span></h1><p class="info-lead">Discover learners by username, follow their journey and celebrate progress.</p></header>
      <nav class="social-tabs" aria-label="Community sections">
        <a href="#/community/activity" class="${activeMode === 'activity' ? 'active' : ''}">Activity</a>
        <a href="#/community" class="${activeMode === 'discover' ? 'active' : ''}">Discover</a>
        <a href="#/community/followers" class="${activeMode === 'followers' ? 'active' : ''}">Followers</a>
        <a href="#/community/following" class="${activeMode === 'following' ? 'active' : ''}">Following</a>
      </nav>
      <div id="social-content" class="social-content"><p class="social-loading">Loading community…</p></div>
    </section>`;
  const content = $('#social-content', root);

  const wireFollowButtons = () => {
    content.querySelectorAll('[data-follow-uid]').forEach(button => {
      button.addEventListener('click', async () => {
        const targetUid = button.dataset.followUid;
        const next = button.dataset.following !== 'true';
        button.disabled = true;
        try {
          await setFollowing(targetUid, next);
          button.dataset.following = String(next);
          button.textContent = next ? 'Following' : 'Follow';
        } catch (error) {
          content.querySelector('.social-error')?.remove();
          content.insertAdjacentHTML('afterbegin', `<p class="social-error" role="alert">${esc(error.message || 'Could not update follow status.')}</p>`);
        } finally { button.disabled = false; }
      });
    });
  };

  const renderDiscover = async initial => {
    content.innerHTML = `
      <label class="social-search-label" for="social-search">Search by username</label>
      <div class="social-search"><span aria-hidden="true">⌕</span><input id="social-search" type="search" autocomplete="off" spellcheck="false" placeholder="Enter a username, e.g. sahil_patra" value="${esc(initial || '')}" /><kbd>@username</kbd></div>
      <p class="social-hint">Search matches usernames, not email addresses. Only signed-in learners can see results.</p>
      <div id="social-results" class="social-list" aria-live="polite"><p class="social-empty">Start typing a username to find learners.</p></div>`;
    const input = $('#social-search', content);
    const results = $('#social-results', content);
    const runSearch = async () => {
      const value = input.value.trim();
      if (!value) { results.innerHTML = '<p class="social-empty">Start typing a username to find learners.</p>'; return; }
      results.innerHTML = '<p class="social-loading">Searching…</p>';
      try {
        const users = await searchLearners(value);
        if (disposed || input.value.trim() !== value) return;
        const visible = users.filter(item => item.uid !== uid || item.username === value.replace(/^@/, '').toLowerCase());
        if (!visible.length) { results.innerHTML = '<p class="social-empty">No learners found. Check the username and try again.</p>'; return; }
        const followStates = await Promise.all(visible.map(item => isFollowing(item.uid)));
        if (disposed) return;
        results.innerHTML = visible.map((item, index) => profileCard(item, uid, followStates[index])).join('');
        wireFollowButtons();
      } catch (error) { results.innerHTML = `<p class="social-error" role="alert">${esc(error.message || 'Search is temporarily unavailable.')}</p>`; }
    };
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(runSearch, 300);
    });
    if (initial) await runSearch();
    else input.focus({ preventScroll: true });
  };

  const renderList = async kind => {
    try {
      const users = await getRelationshipList(kind);
      if (disposed) return;
      const followStates = await Promise.all(users.map(item => isFollowing(item.uid)));
      if (disposed) return;
      content.innerHTML = `<h2 class="social-section-title">Your ${kind}</h2>${users.length ? `<div class="social-list">${users.map((item, index) => profileCard(item, uid, followStates[index])).join('')}</div>` : `<p class="social-empty">You don't have any ${kind} yet.</p>`}`;
      wireFollowButtons();
    } catch (error) { content.innerHTML = `<p class="social-error">${esc(error.message || 'Could not load this list.')}</p>`; }
  };

  const renderActivity = async () => {
    content.innerHTML = '<h2 class="social-section-title">Learning activity</h2><p class="social-hint">Recent learning updates shared by learners you follow.</p><p class="social-loading">Loading activity…</p>';
    try {
      const updates = await getFollowingActivity();
      if (disposed) return;
      if (!updates.length) {
        content.innerHTML = '<h2 class="social-section-title">Learning activity</h2><p class="social-empty">No learning updates yet. Follow learners from Discover to see their shared progress here.</p>';
        return;
      }
      let visibleCount = 10;
      const renderItems = () => {
        const items = updates.slice(0, visibleCount);
        content.innerHTML = '<h2 class="social-section-title">Learning activity</h2><p class="social-hint">This feed shows each learner’s latest published progress snapshot, not a complete event history.</p><div class="social-activity-list">' + items.map(profile => {
          const modules = (profile.completedModules || []).slice(-2).map(item => esc(typeof item === 'string' ? item : (item.title || item.id || 'Module')));
          const badges = (profile.achievements || []).length;
          const timestamp = profile.updatedAt && typeof profile.updatedAt.toDate === 'function' ? profile.updatedAt.toDate() : null;
          const date = timestamp && !Number.isNaN(timestamp.getTime()) ? timestamp.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Recently updated';
          return '<article class="social-activity-card"><div class="social-activity-top"><div class="social-avatar" aria-hidden="true">' + esc((profile.fullName || profile.username || 'B').slice(0, 1).toUpperCase()) + '</div><div class="social-user-copy"><a class="social-user-name" href="#/user/' + encodeURIComponent(profile.username) + '">' + esc(profile.fullName || profile.username) + '</a><span>@' + esc(profile.username) + ' · ' + esc(date) + '</span></div><span class="social-you">Following</span></div><p class="social-activity-summary">Shared an updated learning snapshot</p><div class="social-activity-stats"><span><strong>' + (Number(profile.xp) || 0) + '</strong> XP</span><span><strong>Lv ' + (Number(profile.level) || 1) + '</strong></span><span><strong>' + badges + '</strong> badges</span><span><strong>' + (Number(profile.streak) || 0) + '</strong> day streak</span></div>' + (modules.length ? '<p class="social-activity-detail">Completed modules: ' + modules.join(' · ') + '</p>' : '') + '</article>';
        }).join('') + '</div>' + (visibleCount < updates.length ? '<button class="btn ghost social-load-more" id="social-load-more" type="button">Load more</button>' : '');
        $('#social-load-more', content)?.addEventListener('click', () => { visibleCount = Math.min(visibleCount + 10, updates.length); renderItems(); });
      };
      renderItems();
    } catch (error) { if (!disposed) content.innerHTML = '<p class="social-error" role="alert">' + esc(error.message || 'Could not load learning activity.') + '</p>'; }
  };
  const renderPublicProfile = async name => {
    try {
      const profile = await getPublicProfile(name);
      if (disposed) return;
      if (!profile) { content.innerHTML = '<p class="social-empty">This learner profile could not be found.</p>'; return; }
      const [counts, following] = await Promise.all([getFollowCounts(profile.uid), isFollowing(profile.uid)]);
      if (disposed) return;
      const badges = (profile.achievements || []).map(item => `<span class="social-badge" title="${esc(item.name)}">${esc(item.icon)} ${esc(item.name)}</span>`).join('') || '<p class="social-muted">No badges unlocked yet.</p>';
      const modules = (profile.completedModules || []).map(item => esc(typeof item === 'string' ? item : (item.title || item.id || 'Module'))).join(', ') || 'No completed modules shared yet.';
      content.innerHTML = `
        <a class="social-back" href="#/community">← Back to community</a>
        <div class="social-profile-head"><div class="social-avatar large">${esc((profile.fullName || profile.username).slice(0, 1).toUpperCase())}</div><div><h2>${esc(profile.fullName || profile.username)}</h2><p>@${esc(profile.username)}</p></div>${profile.uid === uid ? '<span class="social-you">You</span>' : `<button class="btn social-follow-btn" id="social-profile-follow" type="button" data-follow-uid="${esc(profile.uid)}" data-following="${following ? 'true' : 'false'}">${following ? 'Following' : 'Follow'}</button>`}</div>
        <div class="social-stat-grid"><div><strong>${Number(profile.xp) || 0}</strong><span>Total XP</span></div><div><strong>Lv ${Number(profile.level) || 1}</strong><span>${esc(profile.levelTitle || 'Learner')}</span></div><div><strong>${counts.followers}</strong><span>Followers</span></div><div><strong>${counts.following}</strong><span>Following</span></div></div>
        <section class="social-profile-section"><h3>Achievements and badges</h3><div class="social-badges">${badges}</div></section>
        <section class="social-profile-section"><h3>Completed modules</h3><p>${modules}</p></section>
        <section class="social-profile-section"><h3>Weekly league</h3><p>${profile.leagueTier ? `${esc(profile.leagueTier)} · Rank #${Number(profile.leagueRank) || '—'} · ${Number(profile.weeklyXp) || 0} weekly XP` : 'No active weekly league ranking shared yet.'}</p></section>
        <section class="social-profile-section"><h3>Learning streak</h3><p>🔥 ${Number(profile.streak) || 0} days</p></section>`;
      wireFollowButtons();
    } catch (error) { content.innerHTML = `<p class="social-error">${esc(error.message || 'Could not load this profile.')}</p>`; }
  };

  const load = async () => {
    try {
      await publishMyPublicProfile();
      if (mode === 'user') await renderPublicProfile(username);
      else if (activeMode === 'activity') await renderActivity();
      else if (activeMode === 'discover') await renderDiscover('');
      else await renderList(activeMode);
    } catch (error) {
      content.innerHTML = `<p class="social-error" role="alert">${esc(error.message || 'Community could not be loaded.')}</p>`;
    }
  };
  void load();
  return () => { disposed = true; clearTimeout(searchTimer); };
}
