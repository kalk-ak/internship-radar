import { isSweTitle } from "../simplify";
import type { AtsBoard, Role } from "../types";
import { classifyCategory, extractSponsorship, extractTerms, isInternshipRole, isTechInternship } from "./classify";

const USER_AGENT = "internship-radar (+https://github.com/kalk-ak/internship-radar)";
const BOARD_TIMEOUT_MS = 8_000;

async function fetchJson<T>(url: string, init: RequestInit = {}): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      cache: "no-store",
      headers: { "User-Agent": USER_AGENT, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(BOARD_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let idx = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (idx < items.length) {
        const i = idx++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

function parseTimestamp(raw: string | number | undefined | null, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw === "string" && raw.trim()) {
    const t = Date.parse(raw);
    if (Number.isFinite(t)) return t;
  }
  return fallback;
}

function makeRole(
  fields: {
    id: string;
    company: string;
    title: string;
    url: string;
    locations: string[];
    postedAt: number;
    department?: string;
    sponsorshipText?: string;
    source: string;
  },
  isHot: (company: string) => boolean,
): Role {
  const title = fields.title.trim();
  const company = fields.company.trim();
  const category = classifyCategory(title, fields.department);
  return {
    id: fields.id,
    company,
    title,
    url: fields.url,
    locations: fields.locations.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 6),
    terms: extractTerms(title),
    category,
    sponsorship: extractSponsorship(fields.sponsorshipText ?? title),
    postedAt: fields.postedAt,
    hot: isHot(company),
    swe: category === "Software" || isSweTitle(title),
    source: fields.source,
  };
}

/* ------------------------------------------------------------ Greenhouse */

interface GreenhouseResponse {
  jobs?: {
    id: number;
    title: string;
    absolute_url: string;
    location?: { name?: string };
    first_published?: string;
    updated_at?: string;
    departments?: { name?: string }[];
  }[];
}

export async function scrapeGreenhouse(boards: AtsBoard[], isHot: (c: string) => boolean, now = Date.now()): Promise<Role[]> {
  const groups = await mapLimit(boards, 14, async (board) => {
    const data = await fetchJson<GreenhouseResponse>(
      `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board.slug)}/jobs?content=false`,
    );
    if (!data?.jobs?.length) return [] as Role[];
    const roles: Role[] = [];
    for (const job of data.jobs) {
      if (!job.title || !job.absolute_url) continue;
      const dept = job.departments?.map((d) => d.name).filter(Boolean).join(" ");
      if (!isInternshipRole(job.title) || !isTechInternship(job.title, dept)) continue;
      roles.push(
        makeRole(
          {
            id: `gh:${board.slug}:${job.id}`,
            company: board.company,
            title: job.title,
            url: job.absolute_url,
            locations: job.location?.name ? job.location.name.split(/\s*;\s*/) : [],
            postedAt: parseTimestamp(job.first_published || job.updated_at, now),
            department: dept,
            source: "Greenhouse",
          },
          isHot,
        ),
      );
    }
    return roles;
  });
  return groups.flat();
}

/* ----------------------------------------------------------------- Ashby */

interface AshbyResponse {
  jobs?: {
    id: string;
    title: string;
    department?: string;
    team?: string;
    employmentType?: string;
    location?: string;
    secondaryLocations?: { location?: string }[];
    publishedAt?: string;
    isListed?: boolean;
    jobUrl?: string;
    applyUrl?: string;
  }[];
}

export async function scrapeAshby(boards: AtsBoard[], isHot: (c: string) => boolean, now = Date.now()): Promise<Role[]> {
  const groups = await mapLimit(boards, 12, async (board) => {
    const data = await fetchJson<AshbyResponse>(
      `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board.slug)}`,
    );
    if (!data?.jobs?.length) return [] as Role[];
    const roles: Role[] = [];
    for (const job of data.jobs) {
      if (job.isListed === false || !job.title) continue;
      const url = job.jobUrl || job.applyUrl;
      if (!url) continue;
      const dept = [job.department, job.team].filter(Boolean).join(" ");
      if (!isInternshipRole(job.title, { commitment: job.employmentType }) || !isTechInternship(job.title, dept)) continue;
      const locations = [job.location, ...(job.secondaryLocations ?? []).map((s) => s.location)].filter(
        (v): v is string => Boolean(v),
      );
      roles.push(
        makeRole(
          {
            id: `ashby:${board.slug}:${job.id}`,
            company: board.company,
            title: job.title,
            url,
            locations,
            postedAt: parseTimestamp(job.publishedAt, now),
            department: dept,
            source: "Ashby",
          },
          isHot,
        ),
      );
    }
    return roles;
  });
  return groups.flat();
}

/* ----------------------------------------------------------------- Lever */

interface LeverPosting {
  id: string;
  text: string;
  hostedUrl?: string;
  applyUrl?: string;
  createdAt?: number;
  categories?: {
    commitment?: string;
    department?: string;
    team?: string;
    location?: string;
    allLocations?: string[];
  };
}

export async function scrapeLever(boards: AtsBoard[], isHot: (c: string) => boolean, now = Date.now()): Promise<Role[]> {
  const groups = await mapLimit(boards, 10, async (board) => {
    const data = await fetchJson<LeverPosting[]>(
      `https://api.lever.co/v0/postings/${encodeURIComponent(board.slug)}?mode=json`,
    );
    if (!Array.isArray(data) || !data.length) return [] as Role[];
    const roles: Role[] = [];
    for (const job of data) {
      const url = job.hostedUrl || job.applyUrl;
      if (!job.text || !url) continue;
      const dept = [job.categories?.department, job.categories?.team].filter(Boolean).join(" ");
      if (!isInternshipRole(job.text, { commitment: job.categories?.commitment }) || !isTechInternship(job.text, dept)) continue;
      const locations = job.categories?.allLocations?.length
        ? job.categories.allLocations
        : job.categories?.location
          ? [job.categories.location]
          : [];
      roles.push(
        makeRole(
          {
            id: `lever:${board.slug}:${job.id}`,
            company: board.company,
            title: job.text,
            url,
            locations,
            postedAt: parseTimestamp(job.createdAt, now),
            department: dept,
            source: "Lever",
          },
          isHot,
        ),
      );
    }
    return roles;
  });
  return groups.flat();
}

/* ------------------------------------------------------- SmartRecruiters */

interface SmartRecruitersResponse {
  content?: {
    id: string;
    name: string;
    releasedDate?: string;
    location?: { fullLocation?: string; city?: string; region?: string; country?: string; remote?: boolean };
    department?: { label?: string };
  }[];
}

export async function scrapeSmartRecruiters(boards: AtsBoard[], isHot: (c: string) => boolean, now = Date.now()): Promise<Role[]> {
  const groups = await mapLimit(boards, 6, async (board) => {
    const data = await fetchJson<SmartRecruitersResponse>(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board.slug)}/postings?limit=100&q=intern`,
    );
    if (!data?.content?.length) return [] as Role[];
    const roles: Role[] = [];
    for (const job of data.content) {
      if (!job.name || !job.id) continue;
      const dept = job.department?.label;
      if (!isInternshipRole(job.name) || !isTechInternship(job.name, dept)) continue;
      const loc =
        job.location?.fullLocation ||
        [job.location?.city, job.location?.region, job.location?.country?.toUpperCase()].filter(Boolean).join(", ");
      roles.push(
        makeRole(
          {
            id: `sr:${board.slug.toLowerCase()}:${job.id}`,
            company: board.company,
            title: job.name,
            url: `https://jobs.smartrecruiters.com/${encodeURIComponent(board.slug)}/${job.id}`,
            locations: loc ? [loc] : job.location?.remote ? ["Remote"] : [],
            postedAt: parseTimestamp(job.releasedDate, now),
            department: dept,
            source: "SmartRecruiters",
          },
          isHot,
        ),
      );
    }
    return roles;
  });
  return groups.flat();
}

/* --------------------------------------------------------------- Workday */

interface WorkdayResponse {
  jobPostings?: {
    title: string;
    externalPath?: string;
    locationsText?: string;
    postedOn?: string;
    bulletFields?: string[];
  }[];
}

function parseWorkdayPostedOn(raw: string | undefined, now: number): number {
  if (!raw) return now;
  const s = raw.toLowerCase();
  if (s.includes("today")) return now;
  if (s.includes("yesterday")) return now - 86_400_000;
  const days = s.match(/(\d+)\+?\s+days?\s+ago/);
  if (days) return now - Number(days[1]) * 86_400_000;
  return now;
}

export async function scrapeWorkday(boards: AtsBoard[], isHot: (c: string) => boolean, now = Date.now()): Promise<Role[]> {
  if (!boards.length) return [];
  // Polite concurrency=1 for Workday endpoints to avoid 429 rate limits.
  const groups = await mapLimit(boards, 1, async (board) => {
    const [host, tenant, site] = board.slug.split("|");
    if (!host || !tenant || !site) return [] as Role[];
    const data = await fetchJson<WorkdayResponse>(`https://${host}/wday/cxs/${tenant}/${site}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText: "intern" }),
    });
    if (!data?.jobPostings?.length) return [] as Role[];
    const roles: Role[] = [];
    for (const job of data.jobPostings) {
      if (!job.title || !job.externalPath) continue;
      if (!isInternshipRole(job.title) || !isTechInternship(job.title)) continue;
      const reqId = job.bulletFields?.[0] || job.externalPath.split("/").pop() || job.title;
      roles.push(
        makeRole(
          {
            id: `wd:${tenant.toLowerCase()}:${reqId}`,
            company: board.company,
            title: job.title,
            url: `https://${host}/${site}${job.externalPath}`,
            locations: job.locationsText ? [job.locationsText] : [],
            postedAt: parseWorkdayPostedOn(job.postedOn, now),
            source: "Workday",
          },
          isHot,
        ),
      );
    }
    return roles;
  });
  return groups.flat();
}

/* ----------------------------------------------------- Custom Career APIs */

interface AmazonResponse {
  jobs?: {
    id_icims?: string;
    id?: string;
    title: string;
    job_path: string;
    location?: string;
    normalized_location?: string;
    posted_date?: string;
    job_category?: string;
  }[];
}

export async function scrapeAmazon(isHot: (c: string) => boolean, now = Date.now()): Promise<Role[]> {
  const data = await fetchJson<AmazonResponse>(
    "https://www.amazon.jobs/en/search.json?base_query=intern&category_type=studentprograms&result_limit=100&sort=recent",
  );
  if (!data?.jobs?.length) return [];
  const roles: Role[] = [];
  for (const job of data.jobs) {
    const jobId = job.id_icims || job.id;
    if (!job.title || !job.job_path || !jobId) continue;
    if (!isInternshipRole(job.title) || !isTechInternship(job.title, job.job_category)) continue;
    const loc = job.normalized_location || job.location || "";
    roles.push(
      makeRole(
        {
          id: `amz:${jobId}`,
          company: "Amazon",
          title: job.title,
          url: `https://www.amazon.jobs${job.job_path}`,
          locations: loc ? [loc] : [],
          postedAt: parseTimestamp(job.posted_date, now),
          department: job.job_category,
          source: "Amazon",
        },
        isHot,
      ),
    );
  }
  return roles;
}

interface AtlassianListing {
  id: number | string;
  title: string;
  locations?: string[];
  category?: string;
  type?: string;
  portalJobPost?: { portalUrl?: string; updatedDate?: string };
}

export async function scrapeAtlassian(isHot: (c: string) => boolean, now = Date.now()): Promise<Role[]> {
  const data = await fetchJson<AtlassianListing[]>("https://www.atlassian.com/endpoint/careers/listings");
  if (!Array.isArray(data) || !data.length) return [];
  const roles: Role[] = [];
  for (const job of data) {
    const url = job.portalJobPost?.portalUrl;
    if (!job.title || !url) continue;
    if (!isInternshipRole(job.title, { category: job.category, commitment: job.type })) continue;
    if (!isTechInternship(job.title, job.category)) continue;
    const locations = (job.locations ?? []).map((l) => l.replace(/\s*-\s+/g, ", ").replace(/\s+/g, " ").trim());
    roles.push(
      makeRole(
        {
          id: `atlassian:${job.id}`,
          company: "Atlassian",
          title: job.title,
          url,
          locations,
          postedAt: parseTimestamp(job.portalJobPost?.updatedDate, now),
          department: job.category,
          source: "Atlassian",
        },
        isHot,
      ),
    );
  }
  return roles;
}

/** Verifies a custom ATS board returns HTTP 200 JSON before saving it in /admin. */
export async function verifyAtsBoard(board: AtsBoard): Promise<{ ok: true; totalJobs: number } | { ok: false; detail: string }> {
  const slug = board.slug.trim();
  if (!slug || !board.company.trim()) return { ok: false, detail: "Enter both a company name and board slug." };
  if (board.kind === "greenhouse") {
    const data = await fetchJson<GreenhouseResponse>(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=false`);
    return Array.isArray(data?.jobs)
      ? { ok: true, totalJobs: data.jobs.length }
      : { ok: false, detail: `Greenhouse board "${slug}" was not found.` };
  }
  if (board.kind === "ashby") {
    const data = await fetchJson<AshbyResponse>(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`);
    return Array.isArray(data?.jobs)
      ? { ok: true, totalJobs: data.jobs.length }
      : { ok: false, detail: `Ashby board "${slug}" was not found.` };
  }
  if (board.kind === "lever") {
    const data = await fetchJson<LeverPosting[]>(`https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`);
    return Array.isArray(data)
      ? { ok: true, totalJobs: data.length }
      : { ok: false, detail: `Lever board "${slug}" was not found.` };
  }
  if (board.kind === "smartrecruiters") {
    const data = await fetchJson<{ totalFound?: number }>(
      `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(slug)}/postings?limit=1`,
    );
    return typeof data?.totalFound === "number"
      ? { ok: true, totalJobs: data.totalFound }
      : { ok: false, detail: `SmartRecruiters company "${slug}" was not found.` };
  }
  if (board.kind === "workday") {
    const [host, tenant, site] = slug.split("|");
    if (!host || !tenant || !site) return { ok: false, detail: "Workday slug format: host|tenant|site (e.g. nvidia.wd5.myworkdayjobs.com|nvidia|NVIDIAExternalCareerSite)" };
    const data = await fetchJson<WorkdayResponse>(`https://${host}/wday/cxs/${tenant}/${site}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ appliedFacets: {}, limit: 1, offset: 0, searchText: "intern" }),
    });
    return Array.isArray(data?.jobPostings)
      ? { ok: true, totalJobs: data.jobPostings.length }
      : { ok: false, detail: `Workday site "${slug}" rejected or rate-limited the request.` };
  }
  return { ok: false, detail: "Unsupported ATS type." };
}
