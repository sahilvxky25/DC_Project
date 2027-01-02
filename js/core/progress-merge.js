/**
 * Pure progress helpers shared by storage.js: the empty progress shape, normalisation, and the
 * conservative snapshot merge. No DOM, Firebase or localStorage access, so it is unit-testable
 * with `node --test tests/`.
 */

const MAX_LEARNING_EVENTS = 5000;

/**
 * Builds a brand-new, empty progress object.
 * @returns {{resetAt:number,visited:Object,flags:Object,ach:Object,runs:Array,stats:Object,notes:Object,tut:Object,theme:string,last:string}}
 */
export const fresh = () => ({
  visited: {},
  flags: {},
  ach: {},
  runs: [],
  stats: { subnetOk: 0, quizBest: 0, quizRuns: 0 },
  notes: {},
  tut: {},
  theme: '',
  last: '',
  // Epoch ms of the most recent "Reset progress". Any data last written before the newest
  // reset is discarded when snapshots are merged, so a reset cannot be undone by a sync.
  resetAt: 0,
});


export function normaliseProgress(value) {
  const defaults = fresh();
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = Object.assign(defaults, source);
  for (const key of ['visited', 'flags', 'ach', 'notes', 'tut']) {
    result[key] = result[key] && typeof result[key] === 'object' && !Array.isArray(result[key])
      ? result[key]
      : {};
  }
  result.runs = Array.isArray(result.runs) ? result.runs : [];
  result.stats = Object.assign(fresh().stats,
    result.stats && typeof result.stats === 'object' ? result.stats : {});
  result.theme = typeof result.theme === 'string' ? result.theme : '';
  result.last = typeof result.last === 'string' ? result.last : '';
  result.resetAt = Number.isFinite(Number(result.resetAt)) && Number(result.resetAt) > 0 ? Number(result.resetAt) : 0;
  return result;
}

function mergeTimestampMaps(localMap, cloudMap) {
  const merged = { ...cloudMap, ...localMap };
  for (const key of Object.keys(merged)) {
    const localValue = localMap?.[key];
    const cloudValue = cloudMap?.[key];
    if (typeof localValue === 'number' && typeof cloudValue === 'number') {
      merged[key] = Math.max(localValue, cloudValue);
    } else if (localValue === undefined) {
      merged[key] = cloudValue;
    } else if (cloudValue === undefined) {
      merged[key] = localValue;
    }
  }
  return merged;
}

/**
 * Merge snapshots conservatively: union visited markers/achievements/flags, preserve the higher
 * numeric stats and best scores, deduplicate run history, and take preference/note fields from the
 * newest snapshot. This avoids losing progress when two devices have been used offline.
 */
export function mergeProgress(localValue, cloudValue, localTime = 0, cloudTime = 0, { respectReset = true } = {}) {
  let local = normaliseProgress(localValue);
  let cloud = normaliseProgress(cloudValue);
  // A reset wins over everything recorded before it. The side that has not seen the newest reset
  // (an older cache, or another device) is treated as empty instead of being unioned back in.
  // respectReset is false only when folding in a signed-out guest snapshot, which is new content
  // created after the account's reset rather than stale data.
  const resetAt = Math.max(local.resetAt, cloud.resetAt);
  if (respectReset) {
    const wipe = side => ({ ...fresh(), theme: side.theme, resetAt });
    if (local.resetAt < resetAt) local = wipe(local);
    if (cloud.resetAt < resetAt) cloud = wipe(cloud);
  }
  const localIsNewer = localTime >= cloudTime;
  const newer = localIsNewer ? local : cloud;
  const older = localIsNewer ? cloud : local;

  const runsByKey = new Map();
  for (const run of [...(cloud.runs || []), ...(local.runs || [])]) {
    if (!run || typeof run !== 'object') continue;
    const key = run.ts != null ? String(run.ts) : JSON.stringify(run);
    runsByKey.set(key, run);
  }
  const runs = [...runsByKey.values()]
    .sort((a, b) => (Number(b.ts) || 0) - (Number(a.ts) || 0))
    .slice(0, 12);

  const stats = { ...cloud.stats, ...local.stats };
  for (const key of new Set([...Object.keys(local.stats), ...Object.keys(cloud.stats)])) {
    const a = local.stats[key];
    const b = cloud.stats[key];
    if (typeof a === 'number' && typeof b === 'number') stats[key] = Math.max(a, b);
    else if (a === undefined) stats[key] = b;
    else if (b === undefined) stats[key] = a;
  }

  const eventById = new Map();
  for (const event of [...(cloud.notes.learningEvents || []), ...(local.notes.learningEvents || [])]) {
    if (event && event.id) eventById.set(event.id, event);
  }
  const learningEvents = [...eventById.values()]
    .sort((a, b) => (Number(b.timestamp) || 0) - (Number(a.timestamp) || 0))
    .slice(0, MAX_LEARNING_EVENTS);

  return normaliseProgress({
    ...newer,
    visited: mergeTimestampMaps(local.visited, cloud.visited),
    flags: mergeTimestampMaps(local.flags, cloud.flags),
    ach: mergeTimestampMaps(local.ach, cloud.ach),
    runs,
    stats,
    notes: { ...older.notes, ...newer.notes, learningEvents },
    tut: { ...older.tut, ...newer.tut },
    theme: newer.theme,
    last: newer.last || older.last || '',
    resetAt,
  });
}
