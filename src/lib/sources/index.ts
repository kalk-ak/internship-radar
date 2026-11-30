import type { AtsBoard, Role, SourceHealth } from "../types";
import {
  scrapeAmazon,
  scrapeAshby,
  scrapeAtlassian,
  scrapeGreenhouse,
  scrapeLever,
  scrapeSmartRecruiters,
  scrapeWorkday,
} from "./ats";
import { mergeAtsBoards, SOURCE_DEFINITIONS } from "./boards";
import { scrapeJobrightRepo, scrapeSpeedyApplyRepo, scrapeVanshRepo } from "./repos";

export interface SourceRunOutput {
  id: string;
  label: string;
  priority: number; // lower = higher priority during dedup (direct ATS beats aggregators)
  changed: boolean;
  roles: Role[];
  health: SourceHealth;
}

export interface ExtraSourcesOptions {
  disabledSources?: string[];
  customBoards?: AtsBoard[];
  prevHealth?: Record<string, SourceHealth>;
  isHot: (company: string) => boolean;
  force?: boolean;
  now?: number;
}

const LABELS = Object.fromEntries(SOURCE_DEFINITIONS.map((d) => [d.id, d.label]));

async function timedSource(
  id: string,
  priority: number,
  prev: SourceHealth | undefined,
  now: number,
  fn: () => Promise<{ changed: boolean; roles: Role[]; etag?: string; repo?: string }>,
): Promise<SourceRunOutput> {
  const start = Date.now();
  const label = LABELS[id] ?? id;
  try {
    const res = await fn();
    const durationMs = Date.now() - start;
    return {
      id,
      label,
      priority,
      changed: res.changed,
      roles: res.roles,
      health: {
        id,
        label,
        lastRunAt: now,
        lastSuccessAt: now,
        openRoles: res.changed ? res.roles.length : (prev?.openRoles ?? 0),
        newRoles: 0,
        durationMs,
        etag: res.etag ?? prev?.etag,
        repo: res.repo ?? prev?.repo,
        baselined: prev?.baselined,
      },
    };
  } catch (err) {
    const durationMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    return {
      id,
      label,
      priority,
      changed: false,
      roles: [],
      health: {
        id,
        label,
        lastRunAt: now,
        lastSuccessAt: prev?.lastSuccessAt,
        openRoles: prev?.openRoles ?? 0,
        newRoles: 0,
        durationMs,
        error: message.slice(0, 240),
        etag: prev?.etag,
        repo: prev?.repo,
        baselined: prev?.baselined,
      },
    };
  }
}

/**
 * Runs all enabled non-SimplifyJobs sources in parallel with per-source error isolation.
 * Direct ATS APIs get priority 10, direct career APIs 15, and community repos 30
 * (SimplifyJobs sits at priority 20) so direct apply links always win deduplication.
 */
export async function runExtraSources(opts: ExtraSourcesOptions): Promise<SourceRunOutput[]> {
  const now = opts.now ?? Date.now();
  const disabled = new Set(opts.disabledSources ?? []);
  const prev = opts.prevHealth ?? {};
  const allBoards = mergeAtsBoards(opts.customBoards);
  const byKind = (kind: AtsBoard["kind"]) => allBoards.filter((b) => b.kind === kind);

  const tasks: Promise<SourceRunOutput>[] = [];

  if (!disabled.has("greenhouse")) {
    const boards = byKind("greenhouse");
    tasks.push(
      timedSource("greenhouse", 10, prev.greenhouse, now, async () => {
        const roles = await scrapeGreenhouse(boards, opts.isHot, now);
        return { changed: roles.length > 0, roles };
      }),
    );
  }

  if (!disabled.has("ashby")) {
    const boards = byKind("ashby");
    tasks.push(
      timedSource("ashby", 10, prev.ashby, now, async () => {
        const roles = await scrapeAshby(boards, opts.isHot, now);
        return { changed: roles.length > 0, roles };
      }),
    );
  }

  if (!disabled.has("lever")) {
    const boards = byKind("lever");
    tasks.push(
      timedSource("lever", 10, prev.lever, now, async () => {
        const roles = await scrapeLever(boards, opts.isHot, now);
        return { changed: roles.length > 0, roles };
      }),
    );
  }

  if (!disabled.has("smartrecruiters")) {
    const boards = byKind("smartrecruiters");
    tasks.push(
      timedSource("smartrecruiters", 10, prev.smartrecruiters, now, async () => {
        const roles = await scrapeSmartRecruiters(boards, opts.isHot, now);
        return { changed: roles.length > 0, roles };
      }),
    );
  }

  const workdayBoards = byKind("workday");
  if (!disabled.has("workday") && workdayBoards.length > 0) {
    tasks.push(
      timedSource("workday", 12, prev.workday, now, async () => {
        const roles = await scrapeWorkday(workdayBoards, opts.isHot, now);
        return { changed: roles.length > 0, roles };
      }),
    );
  }

  if (!disabled.has("amazon")) {
    tasks.push(
      timedSource("amazon", 15, prev.amazon, now, async () => {
        const roles = await scrapeAmazon(opts.isHot, now);
        return { changed: roles.length > 0, roles };
      }),
    );
  }

  if (!disabled.has("atlassian")) {
    tasks.push(
      timedSource("atlassian", 15, prev.atlassian, now, async () => {
        const roles = await scrapeAtlassian(opts.isHot, now);
        return { changed: roles.length > 0, roles };
      }),
    );
  }

  if (!disabled.has("vanshb03")) {
    tasks.push(
      timedSource("vanshb03", 30, prev.vanshb03, now, async () =>
        scrapeVanshRepo(prev.vanshb03, opts.isHot, Boolean(opts.force), new Date(now)),
      ),
    );
  }

  if (!disabled.has("speedyapply")) {
    tasks.push(
      timedSource("speedyapply", 31, prev.speedyapply, now, async () =>
        scrapeSpeedyApplyRepo(prev.speedyapply, opts.isHot, Boolean(opts.force), new Date(now)),
      ),
    );
  }

  if (!disabled.has("jobright")) {
    tasks.push(
      timedSource("jobright", 32, prev.jobright, now, async () =>
        scrapeJobrightRepo(prev.jobright, opts.isHot, Boolean(opts.force), new Date(now)),
      ),
    );
  }

  return Promise.all(tasks);
}
