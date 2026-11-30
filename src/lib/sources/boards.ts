import type { AtsBoard } from "../types";

export interface SourceDefinition {
  id: string;
  label: string;
  kind: "repo" | "ats" | "career-api";
  description: string;
}

export const SOURCE_DEFINITIONS: SourceDefinition[] = [
  { id: "simplify", label: "SimplifyJobs", kind: "repo", description: "SimplifyJobs/SummerYYYY-Internships (listings.json + README)" },
  { id: "greenhouse", label: "Greenhouse ATS", kind: "ats", description: "Direct Greenhouse job board APIs for 45+ top companies & quant firms" },
  { id: "ashby", label: "Ashby ATS", kind: "ats", description: "Direct Ashby job board APIs for OpenAI, Cursor, Notion, Ramp, Snowflake, etc." },
  { id: "lever", label: "Lever ATS", kind: "ats", description: "Direct Lever postings APIs for Palantir, Zoox, Spotify, etc." },
  { id: "smartrecruiters", label: "SmartRecruiters ATS", kind: "ats", description: "Direct SmartRecruiters postings APIs for LinkedIn & ServiceNow" },
  { id: "amazon", label: "Amazon Jobs", kind: "career-api", description: "Direct Amazon Student Programs JSON search API" },
  { id: "atlassian", label: "Atlassian Careers", kind: "career-api", description: "Direct Atlassian careers JSON feed" },
  { id: "vanshb03", label: "Vansh & Ouckah", kind: "repo", description: "vanshb03/SummerYYYY-Internships (listings.json)" },
  { id: "speedyapply", label: "SpeedyApply", kind: "repo", description: "speedyapply/YYYY-SWE-College-Jobs (USA & International internships)" },
  { id: "jobright", label: "Jobright.ai", kind: "repo", description: "jobright-ai daily SWE internships repository" },
  { id: "workday", label: "Workday ATS (Custom)", kind: "ats", description: "Admin-added Workday career sites (runs only when custom Workday boards are added)" },
];

/**
 * Live-verified direct ATS company boards (Greenhouse, Ashby, Lever, SmartRecruiters).
 * Covers FAANG+, top AI labs, and top quant trading firms so Internship Radar detects
 * openings minutes after companies publish them—often ahead of aggregator repos.
 */
export const BUILTIN_ATS_BOARDS: AtsBoard[] = [
  // Greenhouse (47 live-verified boards)
  { kind: "greenhouse", slug: "affirm", company: "Affirm" },
  { kind: "greenhouse", slug: "airbnb", company: "Airbnb" },
  { kind: "greenhouse", slug: "akunacapital", company: "Akuna Capital" },
  { kind: "greenhouse", slug: "akunacapitaloci", company: "Akuna Capital" },
  { kind: "greenhouse", slug: "andurilindustries", company: "Anduril" },
  { kind: "greenhouse", slug: "anthropic", company: "Anthropic" },
  { kind: "greenhouse", slug: "asana", company: "Asana" },
  { kind: "greenhouse", slug: "brex", company: "Brex" },
  { kind: "greenhouse", slug: "chime", company: "Chime" },
  { kind: "greenhouse", slug: "cloudflare", company: "Cloudflare" },
  { kind: "greenhouse", slug: "coinbase", company: "Coinbase" },
  { kind: "greenhouse", slug: "databricks", company: "Databricks" },
  { kind: "greenhouse", slug: "datadog", company: "Datadog" },
  { kind: "greenhouse", slug: "discord", company: "Discord" },
  { kind: "greenhouse", slug: "doordashusa", company: "DoorDash" },
  { kind: "greenhouse", slug: "doordashcanada", company: "DoorDash" },
  { kind: "greenhouse", slug: "dropbox", company: "Dropbox" },
  { kind: "greenhouse", slug: "drweng", company: "DRW" },
  { kind: "greenhouse", slug: "drwuniversityjobs", company: "DRW" },
  { kind: "greenhouse", slug: "drwfr", company: "DRW" },
  { kind: "greenhouse", slug: "duolingo", company: "Duolingo" },
  { kind: "greenhouse", slug: "duolingounirecruitment", company: "Duolingo" },
  { kind: "greenhouse", slug: "figma", company: "Figma" },
  { kind: "greenhouse", slug: "fiveringsllc", company: "Five Rings" },
  { kind: "greenhouse", slug: "imc", company: "IMC Trading" },
  { kind: "greenhouse", slug: "instacart", company: "Instacart" },
  { kind: "greenhouse", slug: "janestreet", company: "Jane Street" },
  { kind: "greenhouse", slug: "jumptrading", company: "Jump Trading" },
  { kind: "greenhouse", slug: "lyft", company: "Lyft" },
  { kind: "greenhouse", slug: "mongodb", company: "MongoDB" },
  { kind: "greenhouse", slug: "nuro", company: "Nuro" },
  { kind: "greenhouse", slug: "optiverus", company: "Optiver" },
  { kind: "greenhouse", slug: "optiverprivate", company: "Optiver" },
  { kind: "greenhouse", slug: "pinterest", company: "Pinterest" },
  { kind: "greenhouse", slug: "point72", company: "Point72" },
  { kind: "greenhouse", slug: "purestorage", company: "Pure Storage" },
  { kind: "greenhouse", slug: "reddit", company: "Reddit" },
  { kind: "greenhouse", slug: "robinhood", company: "Robinhood" },
  { kind: "greenhouse", slug: "roblox", company: "Roblox" },
  { kind: "greenhouse", slug: "samsara", company: "Samsara" },
  { kind: "greenhouse", slug: "scaleai", company: "Scale AI" },
  { kind: "greenhouse", slug: "stripe", company: "Stripe" },
  { kind: "greenhouse", slug: "towerresearchcapital", company: "Tower Research Capital" },
  { kind: "greenhouse", slug: "twitch", company: "Twitch" },
  { kind: "greenhouse", slug: "vercel", company: "Vercel" },
  { kind: "greenhouse", slug: "virtu", company: "Virtu Financial" },
  { kind: "greenhouse", slug: "waymo", company: "Waymo" },
  { kind: "greenhouse", slug: "xai", company: "xAI" },

  // Ashby (23 live-verified boards)
  { kind: "ashby", slug: "benchling", company: "Benchling" },
  { kind: "ashby", slug: "character", company: "Character.ai" },
  { kind: "ashby", slug: "cognition", company: "Cognition" },
  { kind: "ashby", slug: "cohere", company: "Cohere" },
  { kind: "ashby", slug: "cursor", company: "Cursor" },
  { kind: "ashby", slug: "decagon", company: "Decagon" },
  { kind: "ashby", slug: "deliveroo", company: "Deliveroo" },
  { kind: "ashby", slug: "elevenlabs", company: "ElevenLabs" },
  { kind: "ashby", slug: "harvey", company: "Harvey" },
  { kind: "ashby", slug: "linear", company: "Linear" },
  { kind: "ashby", slug: "mistral.ai", company: "Mistral AI" },
  { kind: "ashby", slug: "modal", company: "Modal" },
  { kind: "ashby", slug: "notion", company: "Notion" },
  { kind: "ashby", slug: "old-mission-capital", company: "Old Mission" },
  { kind: "ashby", slug: "openai", company: "OpenAI" },
  { kind: "ashby", slug: "perplexity", company: "Perplexity" },
  { kind: "ashby", slug: "pinecone", company: "Pinecone" },
  { kind: "ashby", slug: "plaid", company: "Plaid" },
  { kind: "ashby", slug: "ramp", company: "Ramp" },
  { kind: "ashby", slug: "replit", company: "Replit" },
  { kind: "ashby", slug: "sierra", company: "Sierra" },
  { kind: "ashby", slug: "snowflake", company: "Snowflake" },
  { kind: "ashby", slug: "vanta", company: "Vanta" },

  // Lever (6 live-verified boards)
  { kind: "lever", slug: "coupa", company: "Coupa" },
  { kind: "lever", slug: "palantir", company: "Palantir" },
  { kind: "lever", slug: "spotify", company: "Spotify" },
  { kind: "lever", slug: "matchgroup", company: "Tinder" },
  { kind: "lever", slug: "weride", company: "WeRide" },
  { kind: "lever", slug: "zoox", company: "Zoox" },

  // SmartRecruiters (2 live-verified boards)
  { kind: "smartrecruiters", slug: "LinkedIn3", company: "LinkedIn" },
  { kind: "smartrecruiters", slug: "ServiceNow", company: "ServiceNow" },
];

export function mergeAtsBoards(custom: AtsBoard[] = []): AtsBoard[] {
  const seen = new Set<string>();
  const out: AtsBoard[] = [];
  for (const board of [...custom, ...BUILTIN_ATS_BOARDS]) {
    const key = `${board.kind}:${board.slug.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(board);
  }
  return out;
}
