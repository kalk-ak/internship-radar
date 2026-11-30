import { buildActivity, type Activity } from "./activity";
import { HOT_FEED_LIMIT, NEW_LISTING_WINDOW_MS, RUN_LOG_LIMIT, SEEN_RETENTION_MS } from "./env";
import { kv } from "./kv";
import { maybeRefreshInstagramToken, notifySubscribers } from "./notify";
import { getSettings } from "./settings";
import { checkReadme, detectRepo, fetchListings, hotMatcher, openRoles } from "./simplify";
import { deduplicateRoles, roleSeenKeys } from "./sources/classify";
import { runExtraSources, type SourceRunOutput } from "./sources/index";
import type { BoardSnapshot, CheckState, Role, RunLog, SourceHealth } from "./types";

export const KEYS = {
  lock: "lock:check",
  state: "state:check",
  seen: "seen",
  feed: "feed:hot",
  board: "board:snapshot",
  runs: "log:runs",
  activity: "stats:activity",
  simplifyRoles: "roles:simplify",
  extraRoles: "roles:extra",
};

const REPO_RECHECK_MS = 12 * 60 * 60 * 1000;
const SCHEDULED = ["qstash", "github-actions", "vercel-schedule"];
export const BOARD_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;
const BOARD_LIMIT = 1000;

export async function getState(): Promise<CheckState> {
  return (await kv().get<CheckState>(KEYS.state)) ?? {};
}

export async function getBoard() {
  return kv().get<BoardSnapshot>(KEYS.board);
}

export async function getFeed(limit = 60) {
  return kv().lrange<Role>(KEYS.feed, 0, limit - 1);
}

export async function getActivity() {
  return kv().get<Activity>(KEYS.activity);
}

export async function getRuns(limit = 50) {
  return kv().lrange<RunLog>(KEYS.runs, 0, limit - 1);
}

function compactRecentRoles(roles: Role[], now: number): Role[] {
  return roles
    .filter((r) => (r.swe || r.hot) && r.postedAt >= now - BOARD_WINDOW_MS)
    .sort((a, b) => b.postedAt - a.postedAt)
    .slice(0, BOARD_LIMIT)
    .map((r) => ({ ...r, locations: r.locations.slice(0, 3) }));
}

function buildBoard(repo: string, roles: Role[], now: number): BoardSnapshot {
  const byCategory: Record<string, number> = {};
  for (const r of roles) byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
  const hot = roles.filter((r) => r.hot);
  return {
    repo,
    updatedAt: now,
    totals: {
      active: roles.length,
      byCategory,
      hot: hot.length,
      hotCompanies: new Set(hot.map((r) => r.company)).size,
    },
    roles: compactRecentRoles(roles, now),
  };
}

/** Checks a batch of roles against the Redis seen-set across ID, canonical URL, and company+title keys. */
async function findUnseenRoles(candidates: Role[]): Promise<Role[]> {
  if (!candidates.length) return [];
  const keyGroups = candidates.map((r) => roleSeenKeys(r));
  const flatKeys = keyGroups.flat();
  const scores = await kv().zmscore(KEYS.seen, flatKeys);
  const unseen: Role[] = [];
  let cursor = 0;
  for (let i = 0; i < candidates.length; i++) {
    const len = keyGroups[i].length;
    let seen = false;
    for (let j = 0; j < len; j++) {
      if (scores[cursor + j] !== null) {
        seen = true;
        break;
      }
    }
    cursor += len;
    if (!seen) unseen.push(candidates[i]);
  }
  return unseen;
}

async function markSeen(roles: Role[], now: number) {
  if (!roles.length) return;
  const map = new Map<string, number>();
  for (const role of roles) {
    const score = Math.max(role.postedAt || now, now);
    for (const key of roleSeenKeys(role)) {
      const prev = map.get(key) ?? 0;
      if (score > prev) map.set(key, score);
    }
  }
  await kv().zadd(
    KEYS.seen,
    [...map.entries()].map(([member, score]) => ({ member, score })),
  );
}

/**
 * One polling cycle across SimplifyJobs + direct company ATS APIs + community repos.
 * Safe to call concurrently (a Redis lock serialises runs) and repeatedly (cross-source
 * seen-set stops duplicate alerts, and each new source baselines silently on its first run).
 */
export async function runCheck(trigger: string, opts: { force?: boolean; extraSources?: boolean } = {}): Promise<RunLog> {
  const started = Date.now();
  const log: RunLog = { at: started, trigger, changed: false, newRoles: 0, newHot: 0, alerts: 0, failures: 0, durationMs: 0 };

  if (!(await kv().set(KEYS.lock, started, { ex: 240, nx: true }))) {
    return { ...log, skipped: "Another check is already running" };
  }

  const state = await getState();
  state.sources = state.sources ?? {};
  try {
    const settings = await getSettings();
    const disabled = new Set(settings.disabledSources ?? []);
    const isHot = hotMatcher(settings.extraHotCompanies);
    await maybeRefreshInstagramToken(settings);

    // 1. SimplifyJobs (primary repo, conditional ETag check)
    let repo = state.repo;
    let simplifyRoles: Role[] | null = null;
    let simplifyChanged = false;
    const simplifyDisabled = disabled.has("simplify");

    if (!simplifyDisabled) {
      const simpStart = Date.now();
      if (!repo || !state.repoCheckedAt || started - state.repoCheckedAt > REPO_RECHECK_MS) {
        repo = await detectRepo();
        state.repoCheckedAt = started;
        if (state.repo && state.repo !== repo) {
          // New recruiting season: re-baseline silently instead of alerting on the whole new list.
          Object.assign(state, { baselineDone: false, listingsEtag: undefined, readmeEtag: undefined });
          if (state.sources.simplify) state.sources.simplify.baselined = false;
        }
        state.repo = repo;
      }
      log.repo = repo;

      const readme = await checkReadme(repo, state.readmeEtag);
      if (readme.changed) {
        state.readmeEtag = readme.etag;
        state.lastReadmeChangeAt = started;
      }

      const listings = await fetchListings(repo, opts.force ? undefined : state.listingsEtag);
      simplifyChanged = listings.changed;
      if (listings.changed) {
        simplifyRoles = openRoles(listings.body, isHot).map((r) => ({ ...r, source: "SimplifyJobs" }));
        await kv().set(KEYS.activity, buildActivity(listings.body, isHot, started));
        await kv().set(KEYS.simplifyRoles, compactRecentRoles(simplifyRoles, started));
        state.listingsEtag = listings.etag;
      }
      const prevSimp = state.sources.simplify;
      state.sources.simplify = {
        id: "simplify",
        label: "SimplifyJobs",
        lastRunAt: started,
        lastSuccessAt: started,
        openRoles: simplifyRoles ? simplifyRoles.length : (prevSimp?.openRoles ?? 0),
        newRoles: 0,
        durationMs: Date.now() - simpStart,
        etag: state.listingsEtag,
        repo,
        baselined: prevSimp?.baselined ?? state.baselineDone,
      };
    }

    // 2. Extra sources: Direct ATS APIs (Greenhouse, Ashby, Lever, SmartRecruiters, Workday),
    //    direct company career APIs (Amazon, Atlassian), and community repos (vanshb03, SpeedyApply, Jobright).
    const runExtra = opts.extraSources ?? true;
    const extraOutputs: SourceRunOutput[] = runExtra
      ? await runExtraSources({
          disabledSources: settings.disabledSources,
          customBoards: settings.customBoards,
          prevHealth: state.sources,
          isHot,
          force: opts.force,
          now: started,
        })
      : [];

    // 3. Diff & baseline per source (new sources baseline silently so enabling scrapers never floods)
    const allFreshCandidates: Role[] = [];
    let anyBaseline = false;
    let anyExtraChanged = false;

    const processSource = async (id: string, roles: Role[], wasBaselined: boolean, health: SourceHealth) => {
      if (!wasBaselined) {
        await markSeen(roles, started);
        health.baselined = true;
        anyBaseline = true;
        return;
      }
      const candidates = roles.filter((r) => r.postedAt >= started - NEW_LISTING_WINDOW_MS);
      const unseen = await findUnseenRoles(candidates);
      health.newRoles = unseen.length;
      if (unseen.length) {
        allFreshCandidates.push(...unseen);
      }
    };

    // Process direct ATS / career APIs FIRST so direct apply URLs win dedup over aggregators
    const sortedExtras = [...extraOutputs].sort((a, b) => a.priority - b.priority);
    for (const out of sortedExtras.filter((o) => o.priority < 20)) {
      if (!out.health.error && out.roles.length > 0) {
        await processSource(out.id, out.roles, Boolean(out.health.baselined), out.health);
      }
      state.sources[out.id] = out.health;
    }

    if (simplifyRoles !== null && state.sources.simplify) {
      const wasBaselined = Boolean(state.sources.simplify.baselined ?? state.baselineDone);
      await processSource("simplify", simplifyRoles, wasBaselined, state.sources.simplify);
      if (!state.baselineDone) {
        const seed = simplifyRoles
          .filter((r) => r.hot)
          .sort((a, b) => b.postedAt - a.postedAt)
          .slice(0, 60)
          .reverse();
        await kv().del(KEYS.feed);
        await kv().lpush(KEYS.feed, seed, HOT_FEED_LIMIT);
        state.baselineDone = true;
        log.baseline = true;
      }
    }

    for (const out of sortedExtras.filter((o) => o.priority >= 20)) {
      if (!out.health.error && out.changed) {
        anyExtraChanged = true;
        await processSource(out.id, out.roles, Boolean(out.health.baselined), out.health);
      }
      state.sources[out.id] = out.health;
    }

    // 4. Deduplicate genuinely new roles across all sources, record them in seen, and notify!
    const fresh = deduplicateRoles(allFreshCandidates).sort((a, b) => a.postedAt - b.postedAt);
    if (fresh.length) {
      await markSeen(fresh, started);
    }
    if (simplifyChanged || anyExtraChanged || fresh.length > 0 || anyBaseline) {
      await kv().zremRangeByScore(KEYS.seen, 0, started - SEEN_RETENTION_MS);
    }

    // 5. Refresh merged board snapshot when Simplify changed, extra sources found new roles, or an extra source baselined
    const updatedExtraSources = sortedExtras.filter((o) => !o.health.error && (o.changed || o.roles.length > 0));
    const extraRolesNow = updatedExtraSources.flatMap((o) => o.roles);
    const shouldRefreshBoard = simplifyChanged || fresh.length > 0 || anyExtraChanged || (anyBaseline && extraRolesNow.length > 0);
    if (shouldRefreshBoard) {
      let cachedSimplify = simplifyRoles ?? (await kv().get<Role[]>(KEYS.simplifyRoles));
      if (!cachedSimplify) {
        const existingBoard = await getBoard();
        cachedSimplify = (existingBoard?.roles ?? []).filter((r) => !r.source || r.source === "SimplifyJobs");
      }
      const prevExtra = (await kv().get<Role[]>(KEYS.extraRoles)) ?? [];
      const updatedSourceNames = new Set(extraRolesNow.map((r) => r.source).filter(Boolean));
      const combinedExtra = updatedExtraSources.length
        ? compactRecentRoles(
            deduplicateRoles([...extraRolesNow, ...prevExtra.filter((r) => !updatedSourceNames.has(r.source))]),
            started,
          )
        : prevExtra;
      if (updatedExtraSources.length) await kv().set(KEYS.extraRoles, combinedExtra);

      const directAts = combinedExtra.filter((r) => r.source && !["Vansh & Ouckah", "SpeedyApply", "Jobright"].includes(r.source));
      const extraRepos = combinedExtra.filter((r) => !r.source || ["Vansh & Ouckah", "SpeedyApply", "Jobright"].includes(r.source));
      const mergedBoardRoles = deduplicateRoles([...directAts, ...cachedSimplify, ...extraRepos]);
      await kv().set(KEYS.board, buildBoard(repo ?? "multi-source", mergedBoardRoles, started));
    }

    const freshHot = fresh.filter((r) => r.hot);
    if (freshHot.length) await kv().lpush(KEYS.feed, freshHot, HOT_FEED_LIMIT);
    log.changed = simplifyChanged || anyExtraChanged || fresh.length > 0;
    log.newRoles = fresh.length;
    log.newHot = freshHot.length;

    if (fresh.length) {
      const result = await notifySubscribers(fresh, settings);
      log.alerts = result.alerted;
      log.failures = result.failures;
      state.lastChangeAt = started;
    } else if (simplifyChanged) {
      state.lastChangeAt = started;
    }

    state.lastError = undefined;
  } catch (err) {
    log.error = err instanceof Error ? err.message : String(err);
    state.lastError = log.error;
    state.lastErrorAt = started;
    console.error("Check failed", err);
  } finally {
    state.lastRunAt = started;
    state.runs = (state.runs ?? 0) + 1;
    log.durationMs = Date.now() - started;
    await kv().set(KEYS.state, state);
    // Quiet runs are only logged occasionally to keep the history readable.
    if (log.changed || log.error || (state.runs ?? 0) % 12 === 0 || !SCHEDULED.includes(trigger)) {
      await kv().lpush(KEYS.runs, [log], RUN_LOG_LIMIT);
    }
    await kv().del(KEYS.lock);
  }
  return log;
}
