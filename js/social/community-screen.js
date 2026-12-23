/** Community activity, discovery, leaderboards, notifications and learner profiles. */
import { auth } from '../auth/firebase-client.js';
import { $, esc } from '../core/utils.js';
import {
  getBlockedLearners, getFollowCounts, getFollowingActivity, getLeaderboard, getNotifications,
  getPublicProfile, getRelationshipList, isFollowing, markNotificationRead,
  publishMyPublicProfile, reportLearner, searchLearners, setBlocked, setFollowing, updateMyProfileBio
} from './social-service.js';

const fmtDate = value => {
  const date = value && typeof value.toDate === 'function' ? value.toDate() : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Recently';
};
const avatar = profile => esc((profile.fullName || profile.username || 'B').slice(0, 1).toUpperCase());
const profileCard = (profile, currentUid, following = false) => `
  <article class="social-user-card">
    <div class="social-avatar" aria-hidden="true">${avatar(profile)}</div>
    <div class="social-user-copy"><a class="social-user-name" href="#/user/${encodeURIComponent(profile.username)}">${esc(profile.fullName || profile.username)}</a><span>@${esc(profile.username)}</span><small>Lv ${Number(profile.level) || 1} · ${Number(profile.xp) || 0} XP</small></div>
    ${profile.uid === currentUid ? '<span class="social-you">You</span>' : `<button class="btn ghost sm social-follow-btn" type="button" data-follow-uid="${esc(profile.uid)}" data-following="${following ? 'true' : 'false'}">${following ? 'Following' : 'Follow'}</button>`}
  </article>`;

function locked(root) {
  root.innerHTML = `<section class="social-page"><div class="social-hero"><span class="info-kicker">BITSECURE COMMUNITY</span><h1>Learn together<span>.</span></h1><p class="info-lead">Find learners, follow their progress and celebrate learning milestones.</p></div><div class="social-lock"><span aria-hidden="true">🔒</span><h2>Community is for signed-in learners</h2><p>Sign in with a verified BitSecure account to use community features. Guest access is disabled.</p><button class="btn" id="social-signin" type="button">Open sign-in</button></div></section>`;
  $('#social-signin', root)?.addEventListener('click', () => document.getElementById('profileSignInBtn')?.click());
  return () => {};
}

export function renderCommunity(root, mode = 'discover', username = '') {
  if (!auth.currentUser?.emailVerified) return locked(root);
  let disposed = false, searchTimer = null;
  const uid = auth.currentUser.uid;
  const modes = ['activity','discover','followers','following','leaderboard','notifications','blocked'];
  const activeMode = modes.includes(mode) ? mode : 'discover';
  root.innerHTML = `
    <section class="social-page">
      <header class="social-hero"><span class="info-kicker">BITSECURE COMMUNITY</span><h1>Learn together<span>.</span></h1><p class="info-lead">Discover learners, share progress, celebrate achievements and grow together.</p></header>
      <nav class="social-tabs" aria-label="Community sections">
        <a href="#/community/activity" class="${activeMode === 'activity' ? 'active' : ''}">Activity</a>
        <a href="#/community" class="${activeMode === 'discover' ? 'active' : ''}">Discover</a>
        <a href="#/community/followers" class="${activeMode === 'followers' ? 'active' : ''}">Followers</a>
        <a href="#/community/following" class="${activeMode === 'following' ? 'active' : ''}">Following</a>
        <a href="#/community/leaderboard" class="${activeMode === 'leaderboard' ? 'active' : ''}">Leaderboard</a>
        <a href="#/community/notifications" class="${activeMode === 'notifications' ? 'active' : ''}">Notifications</a>
        <a href="#/community/blocked" class="${activeMode === 'blocked' ? 'active' : ''}">Blocked</a>
      </nav>
      <div id="social-content" class="social-content"><p class="social-loading">Loading community…</p></div>
    </section>`;
  const content = $('#social-content', root);
  const showError = error => {
    if (!disposed) content.innerHTML = `<p class="social-error" role="alert">${esc(error.message || 'Community action failed.')}</p>`;
  };
  const wireFollowButtons = () => {
    content.querySelectorAll('[data-follow-uid]').forEach(button => {
      button.addEventListener('click', async () => {
        const targetUid = button.dataset.followUid, next = button.dataset.following !== 'true';
        button.disabled = true;
        try {
          await setFollowing(targetUid, next);
          button.dataset.following = String(next);
          button.textContent = next ? 'Following' : 'Follow';
        } catch (error) { showError(error); }
        finally { button.disabled = false; }
      });
    });
  };
  const renderDiscover = async () => {
    content.innerHTML = `<label class="social-search-label" for="social-search">Search by username</label><div class="social-search"><span aria-hidden="true">⌕</span><input id="social-search" type="search" autocomplete="off" spellcheck="false" placeholder="Enter a username" /><kbd>@username</kbd></div><p class="social-hint">Only verified learners are searchable. Email addresses are never shown.</p><div id="social-results" class="social-list" aria-live="polite"><p class="social-empty">Start typing a username to find learners.</p></div>`;
    const input = $('#social-search', content), results = $('#social-results', content);
    const runSearch = async () => {
      const value = input.value.trim();
      if (!value) { results.innerHTML = '<p class="social-empty">Start typing a username to find learners.</p>'; return; }
      results.innerHTML = '<p class="social-loading">Searching…</p>';
      try {
        const users = await searchLearners(value);
        if (disposed || input.value.trim() !== value) return;
        if (!users.length) { results.innerHTML = '<p class="social-empty">No learners found.</p>'; return; }
        const states = await Promise.all(users.map(item => isFollowing(item.uid)));
        if (disposed) return;
        results.innerHTML = users.map((item, i) => profileCard(item, uid, states[i])).join('');
        wireFollowButtons();
      } catch (error) { results.innerHTML = `<p class="social-error" role="alert">${esc(error.message)}</p>`; }
    };
    input.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 300); });
    input.focus({ preventScroll: true });
  };
  const renderRelationships = async kind => {
    const users = await getRelationshipList(kind);
    if (disposed) return;
    const states = await Promise.all(users.map(item => isFollowing(item.uid)));
    if (disposed) return;
    content.innerHTML = `<h2 class="social-section-title">Your ${kind}</h2>${users.length ? '<div class="social-list">' + users.map((item,i) => profileCard(item, uid, states[i])).join('') + '</div>' : `<p class="social-empty">You don't have any ${kind} yet.</p>`}`;
    wireFollowButtons();
  };
  const renderActivity = async () => {
    content.innerHTML = '<h2 class="social-section-title">Learning activity</h2><p class="social-loading">Loading recent events…</p>';
    const events = await getFollowingActivity();
    if (disposed) return;
    if (!events.length) {
      content.innerHTML = '<h2 class="social-section-title">Learning activity</h2><p class="social-empty">No activity yet. Follow learners to see newly completed modules, badges, levels and streak milestones.</p>';
      return;
    }
    let visible = 10;
    const draw = () => {
      const shown = events.slice(0, visible);
      content.innerHTML = '<h2 class="social-section-title">Learning activity</h2><p class="social-hint">Recent milestones shared by learners you follow.</p><div class="social-activity-list">' +
        shown.map(item => `<article class="social-activity-card"><div class="social-activity-top"><div class="social-avatar" aria-hidden="true">${avatar(item.profile)}</div><div class="social-user-copy"><a class="social-user-name" href="#/user/${encodeURIComponent(item.profile.username)}">${esc(item.profile.fullName || item.profile.username)}</a><span>@${esc(item.profile.username)} · ${esc(fmtDate(item.createdAt))}</span></div></div><p class="social-activity-summary">${esc(item.title || 'Learning milestone')}</p><p class="social-activity-detail">${esc(item.detail || '')}</p></article>`).join('') + '</div>' +
        (visible < events.length ? '<button class="btn ghost social-load-more" id="social-activity-more" type="button">Load more</button>' : '');
      $('#social-activity-more', content)?.addEventListener('click', () => { visible = Math.min(visible + 10, events.length); draw(); });
    };
    draw();
  };
  const renderLeaderboard = async () => {
    content.innerHTML = '<h2 class="social-section-title">Learner leaderboard</h2><p class="social-loading">Loading rankings…</p>';
    let kind = 'global';
    const draw = async () => {
      const result = await getLeaderboard(kind);
      if (disposed) return;
      const rows = result.rows || [];
      content.innerHTML = `<h2 class="social-section-title">Learner leaderboard</h2><div class="social-leaderboard-tabs"><button type="button" data-board="global" class="${kind === 'global' ? 'active' : ''}">All-time XP</button><button type="button" data-board="weekly" class="${kind === 'weekly' ? 'active' : ''}">Weekly XP</button><button type="button" data-board="batch" class="${kind === 'batch' ? 'active' : ''}">My batch</button></div>${result.message ? `<p class="social-empty">${esc(result.message)}</p>` : rows.length ? '<ol class="social-ranking-list">' + rows.map((profile,index) => `<li class="social-ranking-row"><span class="social-rank">#${index+1}</span><div class="social-avatar" aria-hidden="true">${avatar(profile)}</div><div class="social-user-copy"><a class="social-user-name" href="#/user/${encodeURIComponent(profile.username)}">${esc(profile.fullName || profile.username)}</a><span>@${esc(profile.username)} · Lv ${Number(profile.level) || 1}</span></div><strong>${kind === 'global' ? Number(profile.xp)||0 : Number(profile.weeklyXp)||0} XP</strong></li>`).join('') + '</ol>' : '<p class="social-empty">No rankings are available yet.</p>'}`;
      content.querySelectorAll('[data-board]').forEach(button => button.addEventListener('click', async () => {
        kind = button.dataset.board; content.innerHTML = '<p class="social-loading">Updating rankings…</p>';
        try { await draw(); } catch (error) { showError(error); }
      }));
    };
    await draw();
  };
  const renderNotifications = async () => {
    const notifications = await getNotifications();
    if (disposed) return;
    content.innerHTML = `<h2 class="social-section-title">Notifications</h2>${notifications.length ? '<div class="social-notification-list">' + notifications.map(item => `<article class="social-notification ${item.isRead ? '' : 'unread'}"><div><strong>${esc(item.actorUsername || 'A BitSecure learner')}</strong> ${esc(item.message || 'interacted with your profile')}<small>${esc(fmtDate(item.createdAt))}</small></div>${item.isRead ? '<span class="social-read-label">Read</span>' : `<button class="btn ghost sm" type="button" data-read-notification="${esc(item.id)}">Mark read</button>`}</article>`).join('') + '</div>' : '<p class="social-empty">You are all caught up. New follower notifications will appear here.</p>'}`;
    content.querySelectorAll('[data-read-notification]').forEach(button => button.addEventListener('click', async () => {
      button.disabled = true;
      try { await markNotificationRead(button.dataset.readNotification); button.closest('.social-notification')?.classList.remove('unread'); button.replaceWith(Object.assign(document.createElement('span'), { className: 'social-read-label', textContent: 'Read' })); }
      catch (error) { showError(error); }
    }));
  };
  const renderBlocked = async () => {
    const users = await getBlockedLearners();
    if (disposed) return;
    content.innerHTML = `<h2 class="social-section-title">Blocked learners</h2>${users.length ? '<div class="social-list">' + users.map(profile => `<article class="social-user-card"><div class="social-avatar">${avatar(profile)}</div><div class="social-user-copy"><strong>${esc(profile.fullName || profile.username)}</strong><span>@${esc(profile.username)}</span></div><button class="btn ghost sm" type="button" data-unblock-uid="${esc(profile.uid)}">Unblock</button></article>`).join('') + '</div>' : '<p class="social-empty">You have not blocked anyone.</p>'}`;
    content.querySelectorAll('[data-unblock-uid]').forEach(button => button.addEventListener('click', async () => {
      button.disabled = true;
      try { await setBlocked(button.dataset.unblockUid, false); await renderBlocked(); }
      catch (error) { showError(error); }
    }));
  };
  const renderPublicProfile = async name => {
    const profile = await getPublicProfile(name);
    if (disposed) return;
    if (!profile) { content.innerHTML = '<p class="social-empty">This learner profile could not be found or is unavailable.</p>'; return; }
    const ownProfile = profile.uid === uid;
    const [counts, following] = await Promise.all([getFollowCounts(profile.uid), isFollowing(profile.uid)]);
    if (disposed) return;
    const badges = (profile.achievements || []).map(item => `<span class="social-badge" title="${esc(item.name)}">${esc(item.icon)} ${esc(item.name)}</span>`).join('') || '<p class="social-muted">No badges unlocked yet.</p>';
    const modules = (profile.completedModules || []).slice(-8).reverse().map(item => esc(typeof item === 'string' ? item : item.title || item.id || 'Module'));
    const xp = Math.max(0, Number(profile.xp) || 0), into = xp % 150;
    const completeness = [profile.username, profile.fullName, profile.level, profile.achievements?.length, profile.completedModules?.length].filter(Boolean).length * 20;
    content.innerHTML = `
      <a class="social-back" href="#/community">← Back to community</a>
      <div class="social-profile-head"><div class="social-avatar large">${avatar(profile)}</div><div><h2>${esc(profile.fullName || profile.username)}</h2><p>@${esc(profile.username)}</p></div>${ownProfile ? '<span class="social-you">You</span>' : `<button class="btn social-follow-btn" id="social-profile-follow" data-follow-uid="${esc(profile.uid)}" data-following="${following ? 'true' : 'false'}" type="button">${following ? 'Following' : 'Follow'}</button><button class="btn ghost sm" id="social-profile-block" type="button">Block</button><button class="btn ghost sm" id="social-profile-report" type="button">Report</button>`}</div>
      <div class="social-stat-grid"><div><strong>${xp}</strong><span>Total XP</span></div><div><strong>Lv ${Number(profile.level)||1}</strong><span>${esc(profile.levelTitle || 'Learner')}</span></div><div><strong>${counts.followers}</strong><span>Followers</span></div><div><strong>${counts.following}</strong><span>Following</span></div></div>
      <section class="social-profile-section"><h3>Level progress</h3><div class="social-progress-track"><span style="width:${into / 150 * 100}%"></span></div><p>${into} / 150 XP toward the next level</p></section>
      <section class="social-profile-section"><h3>Profile overview</h3><p>Profile information completeness: ${completeness}%</p><div class="social-progress-track"><span style="width:${completeness}%"></span></div><p>🔥 ${Number(profile.streak)||0} day learning streak · ${(profile.achievements||[]).length} badges · ${(profile.completedModules||[]).length} completed modules</p></section>
      <section class="social-profile-section"><h3>About</h3><p>${esc(profile.bio || 'This learner has not added an introduction yet.')}</p>${ownProfile ? '<form id="social-bio-form" class="social-report-form"><label for="social-bio">Edit your introduction</label><textarea id="social-bio" maxlength="160" rows="3" placeholder="Tell the community a little about your learning goals…">' + esc(profile.bio || '') + '</textarea><small>Up to 160 characters. This text is public to verified learners.</small><button class="btn" type="submit">Save introduction</button></form>' : ''}</section>
      <section class="social-profile-section"><h3>Achievement showcase</h3><div class="social-badges">${badges}</div></section>
      <section class="social-profile-section"><h3>Recently completed modules</h3>${modules.length ? '<ul class="social-module-list">' + modules.map(item => '<li>' + item + '</li>').join('') + '</ul>' : '<p>No completed modules shared yet.</p>'}</section>
      <section class="social-profile-section"><h3>Weekly league</h3><p>${profile.leagueTier ? esc(profile.leagueTier) + ' · Rank #' + (Number(profile.leagueRank)||'—') + ' · ' + (Number(profile.weeklyXp)||0) + ' weekly XP' : 'No active weekly league ranking shared yet.'}</p></section>`;
    wireFollowButtons();
    $('#social-bio-form', content)?.addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget, button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try { await updateMyProfileBio($('#social-bio', form).value); await renderPublicProfile(name); }
      catch (error) { showError(error); button.disabled = false; }
    });
    $('#social-profile-block', content)?.addEventListener('click', async event => {
      const button = event.currentTarget;
      if (!window.confirm('Block this learner? You will both be removed from each other’s follow lists.')) return;
      button.disabled = true;
      try { await setBlocked(profile.uid, true); content.innerHTML = '<p class="social-empty">Learner blocked. Their profile and activity are now hidden from your community views.</p><a class="social-back" href="#/community/blocked">Manage blocked learners</a>'; }
      catch (error) { showError(error); button.disabled = false; }
    });
    $('#social-profile-report', content)?.addEventListener('click', () => {
      const form = document.createElement('form');
      form.className = 'social-report-form';
      form.innerHTML = '<h3>Report this profile</h3><label>Reason<select name="reason" required><option value="">Choose a reason</option><option value="spam">Spam</option><option value="harassment">Harassment</option><option value="impersonation">Impersonation</option><option value="inappropriate">Inappropriate content</option><option value="other">Other</option></select></label><label>Additional details (optional)<textarea name="details" maxlength="500" rows="3"></textarea></label><button class="btn" type="submit">Submit report</button>';
      content.append(form);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const button = form.querySelector('button[type="submit"]'); button.disabled = true;
        try { await reportLearner(profile.uid, form.elements.reason.value, form.elements.details.value); form.innerHTML = '<p class="social-success" role="status">Thank you. Your report has been submitted for review.</p>'; }
        catch (error) { showError(error); button.disabled = false; }
      });
    });
  };

  const load = async () => {
    try {
      await publishMyPublicProfile();
      if (mode === 'user') await renderPublicProfile(username);
      else if (activeMode === 'activity') await renderActivity();
      else if (activeMode === 'discover') await renderDiscover();
      else if (activeMode === 'followers' || activeMode === 'following') await renderRelationships(activeMode);
      else if (activeMode === 'leaderboard') await renderLeaderboard();
      else if (activeMode === 'notifications') await renderNotifications();
      else await renderBlocked();
    } catch (error) { showError(error); }
  };
  void load();
  return () => { disposed = true; clearTimeout(searchTimer); };
}
