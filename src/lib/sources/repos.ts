import { createHash } from "node:crypto";
import { isSweTitle, toRole } from "../simplify";
import type { RawListing, Role } from "../types";
import { classifyCategory, extractSponsorship, extractTerms, isInternshipRole } from "./classify";

const USER_AGENT = "internship-radar (+https://github.com/kalk-ak/internship-radar)";

export interface RepoScrapeResult {
  changed: boolean;
  repo: string;
  etag?: string;
  roles: Role[];
}

async function conditionalFetch(url: string, etag?: string): Promise<{ changed: false; etag?: string } | { changed: true; etag?: string; res: Response }> {
  const headers: Record<string, string> = { "User-Agent": USER_AGENT };
  if (etag) headers["If-None-Match"] = etag;
  const res = await fetch(url, { cache: "no-store", headers, signal: AbortSignal.timeout(20_000) });
  if (res.status === 304) return { changed: false, etag };
  if (!res.ok) throw new Error(`GET ${url} failed with ${res.status}`);
  return { changed: true, etag: res.headers.get("etag") ?? undefined, res };
}

async function detectGithubRepo(candidates: { repo: string; branch: string; path: string }[]): Promise<{ repo: string; branch: string; path: string } | null> {
  for (const c of candidates) {
    try {
      const res = await fetch(`https://raw.githubusercontent.com/${c.repo}/${c.branch}/${c.path}`, {
        method: "HEAD",
        cache: "no-store",
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) return c;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function stableId(prefix: string, company: string, title: string, url: string): string {
  const hash = createHash("sha1").update(`${company.toLowerCase()}|${title.toLowerCase()}|${url}`).digest("base64url").slice(0, 14);
  return `${prefix}:${hash}`;
}

function stripHtml(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, " / ")
    .replace(/<\/br>/gi, " / ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFirstUrl(cell: string): string | null {
  const href = cell.match(/href=["'](https?:\/\/[^"'\s]+)["']/i);
  if (href) return href[1].replace(/&amp;/g, "&");
  const md = cell.match(/\]\((https?:\/\/[^)\s]+)\)/);
  if (md) return md[1];
  const bare = cell.match(/https?:\/\/[^\s|)]+/);
  return bare ? bare[0] : null;
}

function parseAgeOrDate(raw: string, now: number): number {
  const s = stripHtml(raw).trim();
  const rel = s.match(/^(\d+)\s*([hdwm])$/i);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const mult = unit === "h" ? 3_600_000 : unit === "d" ? 86_400_000 : unit === "w" ? 7 * 86_400_000 : 30 * 86_400_000;
    return now - n * mult;
  }
  // e.g. "Nov 30" or "Nov 30, 2026"
  const md = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2})(?:,?\s*(\d{4}))?$/);
  if (md) {
    const year = md[3] ? Number(md[3]) : new Date(now).getUTCFullYear();
    let t = Date.parse(`${md[1]} ${md[2]}, ${year} UTC`);
    if (Number.isFinite(t)) {
      // If parsed date is > 10 days in the future without explicit year, roll back one year.
      if (!md[3] && t - now > 10 * 86_400_000) t = Date.parse(`${md[1]} ${md[2]}, ${year - 1} UTC`);
      return t;
    }
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : now;
}

/**
 * Parses standard GitHub internship markdown tables (used by SpeedyApply, Jobright, etc.).
 * Supports `| Company | Role | Location | ... | Apply | Age/Date |` and `↳` continuation rows.
 */
export function parseMarkdownTableRoles(
  markdown: string,
  opts: { prefix: string; source: string; isHot: (c: string) => boolean; now?: number; defaultTerm?: string },
): Role[] {
  const now = opts.now ?? Date.now();
  const roles: Role[] = [];
  let lastCompany = "";

  for (const line of markdown.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    const cells = trimmed
      .slice(1, -1)
      .split("|")
      .map((c) => c.trim());
    if (cells.length < 4) continue;
    // Skip table header & separator lines
    if (/^[-:\s]+$/.test(cells[0]) || /^company$/i.test(stripHtml(cells[0]))) continue;

    const rawCompany = stripHtml(cells[0]).replace(/^🔥\s*/, "").trim();
    const company = rawCompany === "↳" || rawCompany === "↳" || rawCompany === "" ? lastCompany : rawCompany;
    if (!company) continue;
    lastCompany = company;

    const titleCell = cells[1];
    if (titleCell.includes("🔒")) continue;
    const title = stripHtml(titleCell).replace(/[🛂🇺🇸🔥🎓]+/g, "").trim();
    if (!title) continue;

    // Find the application link cell (prefer the cell containing Apply / href after column 1)
    let url: string | null = null;
    for (let i = 2; i < cells.length; i++) {
      if (cells[i].includes("🔒")) {
        url = null;
        break;
      }
      const found = extractFirstUrl(cells[i]);
      if (found) {
        url = found;
        break;
      }
    }
    if (!url) url = extractFirstUrl(titleCell);
    if (!url) continue;

    const locCell = cells[2] ?? "";
    const locations = locCell
      .replace(/<details>[\s\S]*?<\/details>/gi, (m) => m.replace(/<summary>[\s\S]*?<\/summary>/gi, ""))
      .split(/<\/?br\s*\/?>|\s*;\s*|\s*\/\s*/i)
      .map((l) => stripHtml(l))
      .filter((l) => l && !/^\d+\s+locations?$/i.test(l))
      .slice(0, 6);

    const dateCell = cells[cells.length - 1] ?? "";
    const postedAt = parseAgeOrDate(dateCell, now);
    const terms = extractTerms(title);
    if (!terms.length && opts.defaultTerm) terms.push(opts.defaultTerm);
    const category = classifyCategory(title);

    roles.push({
      id: stableId(opts.prefix, company, title, url),
      company,
      title,
      url,
      locations,
      terms,
      category,
      sponsorship: extractSponsorship(`${titleCell} ${locCell}`),
      postedAt,
      hot: opts.isHot(company),
      swe: category === "Software" || isSweTitle(title),
      source: opts.source,
    });
  }

  return roles;
}

/* ----------------------------------------------------- vanshb03 (JSON) */

export async function scrapeVanshRepo(
  prev: { repo?: string; etag?: string } | undefined,
  isHot: (c: string) => boolean,
  force = false,
  now = new Date(),
): Promise<RepoScrapeResult> {
  const year = now.getUTCFullYear();
  let repo = prev?.repo;
  if (!repo) {
    const found = await detectGithubRepo(
      [year + 2, year + 1, year].map((y) => ({
        repo: `vanshb03/Summer${y}-Internships`,
        branch: "dev",
        path: ".github/scripts/listings.json",
      })),
    );
    repo = found?.repo ?? `vanshb03/Summer${year + 1}-Internships`;
  }
  const url = `https://raw.githubusercontent.com/${repo}/dev/.github/scripts/listings.json`;
  const fetched = await conditionalFetch(url, force ? undefined : prev?.etag);
  if (!fetched.changed) return { changed: false, repo, etag: fetched.etag, roles: [] };
  const body = (await fetched.res.json()) as RawListing[];
  if (!Array.isArray(body)) throw new Error("vanshb03 listings.json is not an array");
  const roles = body
    .filter((l) => l.active && l.is_visible && l.id && l.url)
    .map((l) => {
      const r = toRole(l, isHot);
      const category = l.category ? r.category : classifyCategory(r.title);
      return {
        ...r,
        id: `vansh:${r.id}`,
        category,
        swe: category === "Software" || isSweTitle(r.title),
        source: "Vansh & Ouckah",
      };
    });
  return { changed: true, repo, etag: fetched.etag, roles };
}

/* -------------------------------------------------- SpeedyApply (Markdown) */

export async function scrapeSpeedyApplyRepo(
  prev: { repo?: string; etag?: string } | undefined,
  isHot: (c: string) => boolean,
  force = false,
  now = new Date(),
): Promise<RepoScrapeResult> {
  const year = now.getUTCFullYear();
  let repo = prev?.repo;
  if (!repo) {
    const found = await detectGithubRepo(
      [year + 2, year + 1, year].map((y) => ({
        repo: `speedyapply/${y}-SWE-College-Jobs`,
        branch: "main",
        path: "README.md",
      })),
    );
    repo = found?.repo ?? `speedyapply/${year + 1}-SWE-College-Jobs`;
  }
  const termYear = repo.match(/(202\d)/)?.[1];
  const defaultTerm = termYear ? `Summer ${termYear}` : undefined;
  const usaUrl = `https://raw.githubusercontent.com/${repo}/main/README.md`;
  const fetched = await conditionalFetch(usaUrl, force ? undefined : prev?.etag);
  if (!fetched.changed) return { changed: false, repo, etag: fetched.etag, roles: [] };
  const usaMd = await fetched.res.text();
  let intlMd = "";
  try {
    const intlRes = await fetch(`https://raw.githubusercontent.com/${repo}/main/INTERN_INTL.md`, {
      cache: "no-store",
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    if (intlRes.ok) intlMd = await intlRes.text();
  } catch {
    // optional international file
  }
  const roles = [
    ...parseMarkdownTableRoles(usaMd, { prefix: "speedy", source: "SpeedyApply", isHot, now: now.getTime(), defaultTerm }),
    ...parseMarkdownTableRoles(intlMd, { prefix: "speedy", source: "SpeedyApply", isHot, now: now.getTime(), defaultTerm }),
  ];
  return { changed: true, repo, etag: fetched.etag, roles };
}

/* --------------------------------------------------- Jobright (Markdown) */

export async function scrapeJobrightRepo(
  prev: { repo?: string; etag?: string } | undefined,
  isHot: (c: string) => boolean,
  force = false,
  now = new Date(),
): Promise<RepoScrapeResult> {
  const year = now.getUTCFullYear();
  let repo = prev?.repo;
  if (!repo) {
    const found = await detectGithubRepo(
      [year + 2, year + 1, year].map((y) => ({
        repo: `jobright-ai/${y}-Software-Engineer-Internship`,
        branch: "master",
        path: "README.md",
      })),
    );
    repo = found?.repo ?? `jobright-ai/${year}-Software-Engineer-Internship`;
  }
  const url = `https://raw.githubusercontent.com/${repo}/master/README.md`;
  const fetched = await conditionalFetch(url, force ? undefined : prev?.etag);
  if (!fetched.changed) return { changed: false, repo, etag: fetched.etag, roles: [] };
  const md = await fetched.res.text();
  const roles = parseMarkdownTableRoles(md, { prefix: "jobright", source: "Jobright", isHot, now: now.getTime() }).filter(
    (r) => isInternshipRole(r.title) || r.source === "Jobright",
  );
  return { changed: true, repo, etag: fetched.etag, roles };
}
