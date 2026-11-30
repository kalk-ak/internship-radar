import { describe, expect, it } from "vitest";
import { isDefaultHot } from "../src/lib/companies";
import {
  canonicalUrlKey,
  classifyCategory,
  companyTitleKey,
  deduplicateRoles,
  extractSponsorship,
  extractTerms,
  isInternshipRole,
  isTechInternship,
} from "../src/lib/sources/classify";
import { parseMarkdownTableRoles } from "../src/lib/sources/repos";
import type { Role } from "../src/lib/types";

describe("internship classifier", () => {
  it("recognizes internships and rejects non-intern or recruiter roles", () => {
    expect(isInternshipRole("Software Engineer Intern")).toBe(true);
    expect(isInternshipRole("Quantitative Trading Intern - Summer 2027")).toBe(true);
    expect(isInternshipRole("Software Developer Co-op (Fall 2026)")).toBe(true);
    expect(isInternshipRole("PhD Student Researcher, AI")).toBe(true);
    expect(isInternshipRole("Deployment Strategist", { commitment: "Internship" })).toBe(true);

    expect(isInternshipRole("Internal Tools Software Engineer")).toBe(false);
    expect(isInternshipRole("International Growth Engineer")).toBe(false);
    expect(isInternshipRole("Internship Program Manager")).toBe(false);
    expect(isInternshipRole("University Recruiter")).toBe(false);
    expect(isInternshipRole("Senior Software Engineer")).toBe(false);
    expect(isInternshipRole("Director of Engineering Intern Program")).toBe(false);
  });

  it("filters out non-technical internships on ATS boards", () => {
    expect(isTechInternship("Software Engineering Intern", "Engineering")).toBe(true);
    expect(isTechInternship("Quantitative Research Intern", "Trading")).toBe(true);
    expect(isTechInternship("Product Management Intern", "Product")).toBe(true);
    expect(isTechInternship("Summer Intern 2027", "Engineering")).toBe(true);

    expect(isTechInternship("Legal Intern", "Legal")).toBe(false);
    expect(isTechInternship("Accounting Intern", "Finance")).toBe(false);
    expect(isTechInternship("Brand Marketing Intern", "Marketing")).toBe(false);
    expect(isTechInternship("Human Resources Intern", "People")).toBe(false);
  });

  it("classifies categories accurately", () => {
    expect(classifyCategory("Software Engineer Intern")).toBe("Software");
    expect(classifyCategory("Quantitative Trading Intern")).toBe("Quant");
    expect(classifyCategory("Machine Learning Research Scientist Intern")).toBe("AI/ML/Data");
    expect(classifyCategory("Data Science Intern")).toBe("AI/ML/Data");
    expect(classifyCategory("Data Analyst Intern")).toBe("AI/ML/Data");
    expect(classifyCategory("ASIC Silicon Verification Intern")).toBe("Hardware");
    expect(classifyCategory("Associate Product Manager Intern")).toBe("Product");
    expect(classifyCategory("Product Management Intern")).toBe("Product");
  });

  it("extracts terms and sponsorship flags", () => {
    expect(extractTerms("SWE Intern - Summer 2027 / Fall 2027")).toEqual(["Summer 2027", "Fall 2027"]);
    expect(extractSponsorship("Software Intern 🛂")).toBe("Does Not Offer Sponsorship");
    expect(extractSponsorship("Software Intern 🇺🇸")).toBe("U.S. Citizenship is Required");
    expect(extractSponsorship("Software Intern")).toBe("Other");
  });
});

describe("cross-source deduplication", () => {
  it("normalizes Greenhouse, Ashby, Lever, Amazon URLs identically across hosts", () => {
    expect(canonicalUrlKey("https://boards.greenhouse.io/stripe/jobs/7874965?utm_source=simplify")).toBe("url:gh:7874965");
    expect(canonicalUrlKey("https://stripe.com/jobs/search?gh_jid=7874965")).toBe("url:gh:7874965");
    expect(canonicalUrlKey("https://jobs.ashbyhq.com/openai/6c01266f-6ddb-42d1-a529-84736ae8587a/application")).toBe(
      "url:ashby:openai:6c01266f-6ddb-42d1-a529-84736ae8587a",
    );
    expect(canonicalUrlKey("https://www.amazon.jobs/en/jobs/10617199/software-dev-engineer-intern")).toBe("url:amz:10617199");
    expect(canonicalUrlKey("https://go.vansh.nyc/1Mr?s=y")).toBeNull();
  });

  it("matches equivalent company + title across sources with different URLs", () => {
    expect(companyTitleKey("Stripe, Inc.", "Software Engineer Intern (Summer 2027)")).toBe(
      companyTitleKey("Stripe", "Software Engineering Internship"),
    );
  });

  it("keeps higher-priority ATS source when deduplicating", () => {
    const mk = (over: Partial<Role>): Role => ({
      id: "1",
      company: "Stripe",
      title: "Software Engineer Intern",
      url: "https://stripe.com/jobs/search?gh_jid=7874965",
      locations: ["San Francisco, CA"],
      terms: ["Summer 2027"],
      category: "Software",
      sponsorship: "Other",
      postedAt: Date.now(),
      hot: true,
      swe: true,
      source: "Greenhouse",
      ...over,
    });
    const deduped = deduplicateRoles([
      mk({ id: "gh:stripe:7874965", source: "Greenhouse" }),
      mk({ id: "simplify-uuid-1", url: "https://boards.greenhouse.io/stripe/jobs/7874965?utm_source=Simplify", source: "SimplifyJobs" }),
      mk({ id: "vansh:abc", url: "https://go.vansh.nyc/xyz", title: "Software Engineering Internship - Summer 2027", source: "Vansh & Ouckah" }),
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].source).toBe("Greenhouse");
  });
});

describe("markdown table parser", () => {
  it("parses SpeedyApply / community markdown tables including continuation rows and skips closed roles", () => {
    const now = Date.UTC(2026, 10, 30, 12, 0, 0);
    const md = `
| Company | Role | Location | Salary | Apply | Age |
| --- | --- | --- | --- | --- | --- |
| <a href="https://www.figma.com"><strong>Figma</strong></a> | Software Engineer Intern - 2027 | San Francisco, CA | $60/hr | <a href="https://boards.greenhouse.io/figma/jobs/6241542004">Apply</a> | 2d |
| ↳ | ML Research Intern 🛂 | New York, NY | $65/hr | <a href="https://boards.greenhouse.io/figma/jobs/9999">Apply</a> | 0d |
| Meta | Closed Role 🔒 | Menlo Park, CA | $55/hr | 🔒 | 5d |
`;
    const roles = parseMarkdownTableRoles(md, { prefix: "speedy", source: "SpeedyApply", isHot: isDefaultHot, now });
    expect(roles).toHaveLength(2);
    expect(roles[0].company).toBe("Figma");
    expect(roles[0].hot).toBe(true);
    expect(roles[0].postedAt).toBe(now - 2 * 86_400_000);
    expect(roles[1].company).toBe("Figma");
    expect(roles[1].category).toBe("AI/ML/Data");
    expect(roles[1].sponsorship).toBe("Does Not Offer Sponsorship");
  });

  it("strips Markdown links from Jobright-style tables", () => {
    const now = Date.UTC(2026, 10, 30, 12, 0, 0);
    const md = `
| Company | Job Title | Location | Work Model | Date Posted |
| --- | --- | --- | --- | --- |
| **[Amazon](https://amazon.com)** | **[Software Engineer Intern](https://jobright.ai/jobs/info/abc)** | Seattle, WA | On-site | Nov 30 |
`;
    const roles = parseMarkdownTableRoles(md, { prefix: "jobright", source: "Jobright", isHot: isDefaultHot, now });
    expect(roles).toHaveLength(1);
    expect(roles[0].company).toBe("Amazon");
    expect(roles[0].title).toBe("Software Engineer Intern");
    expect(roles[0].url).toBe("https://jobright.ai/jobs/info/abc");
    expect(roles[0].hot).toBe(true);
  });
});
