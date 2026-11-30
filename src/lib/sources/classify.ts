import { isSweTitle } from "../simplify";
import type { Category, Role } from "../types";

const INTERN_POSITIVE = /\b(intern|internship|internships|co-?op|student researcher|summer analyst)\b/i;
const INTERN_FALSE_POSITIVE =
  /\b(intern(?:ship)?\s+(?:program\s+)?(?:manager|coordinator|recruiter|lead|advisor|specialist)|(?:university|campus|early\s+careers?)\s+(?:recruiter|recruiting|talent|sourcer|program\s+manager)|manager\s+of\s+interns)\b/i;
const SENIORITY_EXCLUDE = /\b(senior|sr\.|staff|principal|director|vice\s+president|vp\b|chief\s+\w+|head\s+of|distinguished|fellow\b)\b/i;

const QUANT_RE = /\b(quant|quantitative|trading|trader|market\s+making|alpha\s+research|systematic\s+research|algorithmic\s+trading|strat(?:egist)?)\b/i;
const AIML_RE =
  /\b(ai\b|ml\b|machine\s+learning|deep\s+learning|data\s+scien\w*|data\s+analy\w*|data\s+engineer\w*|nlp|computer\s+vision|research\s+scientist|applied\s+scientist|research\s+engineer\w*|llm|reinforcement\s+learning|generative\s+ai|analytics|bioinformatics)\b/i;
const HARDWARE_RE =
  /\b(hardware|embedded|firmware|silicon|asic|fpga|vlsi|robotics|electrical\s+engineer\w*|mechanical\s+engineer\w*|chip\s+design|rtl|verification\s+engineer\w*|mechatronics|pcb|photonics|rf\s+engineer\w*|avionics|manufacturing\s+engineer\w*)\b/i;
const PRODUCT_RE =
  /\b(product\s+manag\w*|apm\b|associate\s+product|technical\s+program|tpm\b|program\s+manag\w*|product\s+design\w*|ux\s+design\w*|ux\s+research\w*)\b/i;
const TECH_RE =
  /\b(software|swe\b|sde\b|engineer|engineering|developer|programmer|full[\s-]?stack|back[\s-]?end|front[\s-]?end|mobile|ios|android|devops|sre\b|reliability|infrastructure|platform|systems|security|cyber|cloud|network|compiler|distributed|database|graphics|kernel|web|qa\b|quality\s+assurance|test\s+automation|solutions\s+architect|forward\s+deployed|deployment\s+strategist|technical)\b/i;
const NON_TECH_RE =
  /\b(legal|counsel|attorney|paralegal|marketing|brand|communications|public\s+relations|pr\b|sales|account\s+executive|business\s+development|bdr\b|sdr\b|accounting|accountant|tax\b|audit\b|controller|human\s+resources|hr\b|people\s+ops|recruiting|recruiter|talent|policy|government\s+affairs|facilities|workplace|editorial|journalism|copywriter|social\s+media|graphic\s+design|supply\s+chain|procurement|logistics|customer\s+support|customer\s+success|investor\s+relations|corporate\s+development|m&a|real\s+estate|clinical|nurse|medical)\b/i;

/** Returns true if a job posting is an internship/co-op (not a recruiter or senior full-time role). */
export function isInternshipRole(title: string, extra?: { commitment?: string; category?: string }): boolean {
  if (!title) return false;
  if (INTERN_FALSE_POSITIVE.test(title)) return false;
  if (SENIORITY_EXCLUDE.test(title) && !/\b(intern|co-?op)\b/i.test(title)) return false;
  if (INTERN_POSITIVE.test(title)) {
    // Reject titles like "Senior Manager, ... Intern Program" caught above; also reject "Senior ... Intern" unless PhD/Research
    if (/\b(director|vp\b|vice\s+president|head\s+of|chief)\b/i.test(title)) return false;
    return true;
  }
  const meta = `${extra?.commitment ?? ""} ${extra?.category ?? ""}`;
  if (/\b(intern|internship|co-?op)\b/i.test(meta) && !SENIORITY_EXCLUDE.test(title)) {
    return true;
  }
  return false;
}

/** Filters out clearly non-technical roles (Legal, HR, Sales, Accounting, etc.) from direct ATS dumps. */
export function isTechInternship(title: string, department?: string): boolean {
  const combined = `${title} ${department ?? ""}`;
  if (QUANT_RE.test(title) || AIML_RE.test(title) || HARDWARE_RE.test(title) || PRODUCT_RE.test(title) || TECH_RE.test(title)) {
    return true;
  }
  if (NON_TECH_RE.test(combined)) return false;
  // Fall back to department signal when title is generic like "Summer Intern 2027"
  return Boolean(department && (TECH_RE.test(department) || AIML_RE.test(department) || QUANT_RE.test(department) || HARDWARE_RE.test(department) || PRODUCT_RE.test(department)));
}

/** Maps a raw ATS title + optional department into one of Internship Radar's 5 categories. */
export function classifyCategory(title: string, department?: string): Category {
  const t = title;
  const both = `${title} ${department ?? ""}`;
  if (QUANT_RE.test(t)) return "Quant";
  if (HARDWARE_RE.test(t)) return "Hardware";
  if (PRODUCT_RE.test(t) && !isSweTitle(t)) return "Product";
  if (AIML_RE.test(t) && !/\bsoftware\s+engineer/i.test(t)) return "AI/ML/Data";
  if (isSweTitle(t)) return "Software";
  if (QUANT_RE.test(both)) return "Quant";
  if (HARDWARE_RE.test(both)) return "Hardware";
  if (AIML_RE.test(both)) return "AI/ML/Data";
  if (PRODUCT_RE.test(both)) return "Product";
  return "Software";
}

const TERM_RE = /\b(Summer|Fall|Autumn|Winter|Spring)\s*(202[5-9]|203\d)\b/gi;

export function extractTerms(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(TERM_RE)) {
    const season = m[1].toLowerCase() === "autumn" ? "Fall" : m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    found.add(`${season} ${m[2]}`);
  }
  if (!found.size) {
    const yr = text.match(/\b(202[6-9])\b/);
    if (yr) found.add(yr[1]);
  }
  return [...found];
}

export function extractSponsorship(text: string): string {
  if (/🇺🇸|\bu\.?s\.?\s+citizen(?:ship)?\s+(?:is\s+)?required\b|\bmust\s+be\s+a?\s*u\.?s\.?\s+citizen\b/i.test(text)) {
    return "U.S. Citizenship is Required";
  }
  if (/🛂|\bdoes\s+not\s+offer\s+sponsorship\b|\bno\s+(?:visa\s+)?sponsorship\b|\bwithout\s+(?:requiring\s+)?sponsorship\b/i.test(text)) {
    return "Does Not Offer Sponsorship";
  }
  return "Other";
}

const STRIP_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "ref",
  "source",
  "s",
  "gh_src",
  "lever-source",
  "lever-origin",
  "ashby_jid",
  "iis",
  "iisn",
  "mobile",
  "needsredirect",
];

/** Extracts a provider-level canonical job key from an apply URL (e.g. gh:7874965, lever:<uuid>, ashby:<uuid>). */
export function canonicalUrlKey(rawUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname.replace(/\/+$/, "");

  // Greenhouse job ID (works across boards.greenhouse.io, job-boards.greenhouse.io, AND custom career sites with ?gh_jid=)
  const ghJid = u.searchParams.get("gh_jid") || (host.endsWith("greenhouse.io") ? path.match(/\/jobs\/(\d+)/)?.[1] : null);
  if (ghJid) return `url:gh:${ghJid}`;

  // Ashby UUID
  if (host === "jobs.ashbyhq.com") {
    const m = path.match(/^\/([^/]+)\/([0-9a-f-]{32,36})/i);
    if (m) return `url:ashby:${m[1].toLowerCase()}:${m[2].toLowerCase()}`;
  }

  // Lever UUID
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const m = path.match(/^\/([^/]+)\/([0-9a-f-]{32,36})/i);
    if (m) return `url:lever:${m[1].toLowerCase()}:${m[2].toLowerCase()}`;
  }

  // SmartRecruiters posting ID
  if (host === "jobs.smartrecruiters.com") {
    const m = path.match(/^\/([^/]+)\/(\d+)/);
    if (m) return `url:sr:${m[1].toLowerCase()}:${m[2]}`;
  }

  // Amazon jobs ID
  if (host === "amazon.jobs") {
    const m = path.match(/\/jobs\/(\d+)/);
    if (m) return `url:amz:${m[1]}`;
  }

  // Microsoft Careers ID
  if (host === "apply.careers.microsoft.com" || host === "jobs.careers.microsoft.com") {
    const m = path.match(/\/job\/(\d+)/);
    if (m) return `url:msft:${m[1]}`;
  }

  // Apple Jobs ID
  if (host === "jobs.apple.com") {
    const m = path.match(/\/details\/(\d+)/);
    if (m) return `url:apple:${m[1]}`;
  }

  // Skip opaque URL shorteners for URL-level dedup (rely on company+title key instead)
  if (host === "go.vansh.nyc" || host === "bit.ly" || host === "tinyurl.com" || host === "simplify.jobs") {
    return null;
  }

  for (const p of STRIP_PARAMS) u.searchParams.delete(p);
  u.searchParams.sort();
  const qs = u.searchParams.toString();
  return `url:${host}${path.toLowerCase()}${qs ? `?${qs}` : ""}`.slice(0, 220);
}

const COMPANY_SUFFIX = /\b(inc|llc|ltd|corp|corporation|co|company|technologies|technology|labs|group|holdings|usa|us|global|international|services|solutions)\b/g;

export function normalizeCompanyKey(company: string): string {
  return company
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(COMPANY_SUFFIX, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\bsoftware\s+development\s+engineer(?:ing)?\b/g, "swe")
    .replace(/\bsoftware\s+engineer(?:ing)?\b/g, "swe")
    .replace(/\bsde\b/g, "swe")
    .replace(/\bmachine\s+learning\b/g, "ml")
    .replace(/\binternships?\b/g, "intern")
    .replace(/\bco-?op\b/g, "intern")
    .replace(/\b(summer|fall|spring|winter)\s*202\d\b/g, "")
    .replace(/\b202\d\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function companyTitleKey(company: string, title: string): string {
  return `ct:${normalizeCompanyKey(company)}|${normalizeTitleKey(title)}`.slice(0, 220);
}

/** All seen-set keys that uniquely identify a role across sources. */
export function roleSeenKeys(role: Pick<Role, "id" | "company" | "title" | "url">): string[] {
  const keys = [role.id];
  const urlKey = canonicalUrlKey(role.url);
  if (urlKey) keys.push(urlKey);
  const ct = companyTitleKey(role.company, role.title);
  if (ct.length > 5) keys.push(ct);
  return keys;
}

/**
 * Deduplicates roles across multiple sources. Input order determines priority:
 * earlier sources win (put direct company ATS APIs ahead of community aggregators).
 */
export function deduplicateRoles(roles: Role[]): Role[] {
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const seenCt = new Set<string>();
  const out: Role[] = [];

  for (const role of roles) {
    const urlKey = canonicalUrlKey(role.url);
    const ctKey = companyTitleKey(role.company, role.title);
    if (seenIds.has(role.id) || (urlKey && seenUrls.has(urlKey)) || (ctKey.length > 5 && seenCt.has(ctKey))) {
      continue;
    }
    seenIds.add(role.id);
    if (urlKey) seenUrls.add(urlKey);
    if (ctKey.length > 5) seenCt.add(ctKey);
    out.push(role);
  }
  return out;
}
