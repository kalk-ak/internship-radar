import { describe, expect, it } from "vitest";
import { normalizeNtfyTopic } from "../src/lib/channels";
import { discordPayload, emailContent, ntfyPayload, telegramHtml, templateParams, webPushPayload } from "../src/lib/format";
import { buildAlert } from "../src/lib/match";
import type { Role } from "../src/lib/types";

const roles: Role[] = Array.from({ length: 60 }, (_, i) => ({
  id: String(i),
  company: `Company ${i % 12} <script>`,
  title: `Software Engineer Intern ${"x".repeat(80)} ${i}`,
  url: `https://example.com/${i}?a=1&b=2`,
  locations: ["New York, NY", "Remote"],
  terms: ["Summer 2027"],
  category: "Software",
  sponsorship: "Does Not Offer Sponsorship",
  postedAt: Date.now(),
  hot: i % 2 === 0,
  swe: true,
}));
const alert = buildAlert(roles)!;
const links = { manage: "https://radar.example/manage/abc", board: "https://radar.example" };

describe("formatters", () => {
  it("keeps Telegram messages under the 4096 char limit and escapes HTML", () => {
    const html = telegramHtml(alert, links);
    expect(html.length).toBeLessThan(4096);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&amp;b=2");
  });

  it("respects Discord embed limits", () => {
    const payload = discordPayload(alert, links);
    expect(payload.embeds.length).toBeGreaterThan(0);
    expect(payload.embeds.length).toBeLessThanOrEqual(10);
    let totalEmbedChars = 0;
    for (const e of payload.embeds) {
      expect(e.fields.length).toBeLessThanOrEqual(25);
      totalEmbedChars += e.title.length;
      for (const f of e.fields) totalEmbedChars += f.name.length + f.value.length;
    }
    expect(totalEmbedChars).toBeLessThanOrEqual(6000);
    expect(payload.content.length).toBeLessThanOrEqual(2000);
  });

  it("escapes email HTML", () => {
    const { html, subject } = emailContent(alert, links);
    expect(subject).toBe(alert.headline);
    expect(html).not.toContain("<script>");
  });

  it("produces single-line WhatsApp template params without forbidden whitespace", () => {
    const dirtyAlert = buildAlert([
      { ...roles[0], title: "SWE\nIntern\t(Core)     Team", locations: ["New York,\nNY"] },
    ])!;
    for (const p of templateParams(dirtyAlert, links.board)) {
      expect(p).not.toMatch(/[\r\n\t]/);
      expect(p).not.toMatch(/ {5,}/);
    }
  });

  it("produces concise web push payloads", () => {
    const push = webPushPayload(alert, links);
    expect(push.title.length).toBeLessThanOrEqual(120);
    expect(push.body.length).toBeLessThanOrEqual(240);
    expect(push.url).toBe(links.board);
  });

  it("produces ntfy payloads and normalizes topic names safely", () => {
    const ntfy = ntfyPayload(alert, links);
    expect(ntfy.title.length).toBeLessThanOrEqual(140);
    expect(ntfy.priority).toBe(4);
    expect(ntfy.actions.length).toBe(2);
    expect(normalizeNtfyTopic("https://ntfy.sh/radar-abc_123")).toBe("radar-abc_123");
    expect(normalizeNtfyTopic("ntfy://ntfy.sh/my-topic")).toBe("my-topic");
    expect(normalizeNtfyTopic("https://evil.example/topic")).toBeNull();
    expect(normalizeNtfyTopic("ab")).toBeNull();
  });
});
