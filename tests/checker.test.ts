import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEYS, getFeed, runCheck } from "../src/lib/checker";
import { MemoryKV, setKV } from "../src/lib/kv";
import type { RawListing } from "../src/lib/types";

const now = Math.floor(Date.now() / 1000);
const listing = (id: string, company: string, ageSec = 60): RawListing => ({
  id,
  company_name: company,
  title: "Software Engineer Intern",
  url: `https://example.com/${id}`,
  locations: ["Remote"],
  terms: ["Summer 2027"],
  category: "Software",
  sponsorship: "Other",
  date_posted: now - ageSec,
  active: true,
  is_visible: true,
});

let listings: RawListing[] = [];
let etag = 1;

beforeEach(() => {
  setKV(new MemoryKV());
  process.env.SIMPLIFY_REPO = "SimplifyJobs/Summer2027-Internships";
  listings = [listing("a", "Google"), listing("b", "Acme")];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const ifNoneMatch = (init?.headers as Record<string, string> | undefined)?.["If-None-Match"];
      const tag = `"v${etag}"`;
      if (ifNoneMatch === tag) return new Response(null, { status: 304 });
      const body = url.endsWith("listings.json") ? JSON.stringify(listings) : "# README";
      return new Response(body, { status: 200, headers: { etag: tag } });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runCheck", () => {
  it("baselines on the first run without alerting", async () => {
    const log = await runCheck("test");
    expect(log.baseline).toBe(true);
    expect(log.newRoles).toBe(0);
    expect((await getFeed()).map((r) => r.company)).toEqual(["Google"]);
  });

  it("skips work when nothing changed", async () => {
    await runCheck("test");
    const log = await runCheck("test");
    expect(log.changed).toBe(false);
  });

  it("detects new listings exactly once", async () => {
    await runCheck("test");
    listings.push(listing("c", "Stripe"), listing("d", "Small Co"));
    etag++;
    const first = await runCheck("test");
    expect(first.newRoles).toBe(2);
    expect(first.newHot).toBe(1);
    expect((await getFeed())[0].company).toBe("Stripe");

    etag++;
    const second = await runCheck("test", { force: true });
    expect(second.newRoles).toBe(0);
  });

  it("ignores old listings that appear late", async () => {
    await runCheck("test");
    listings.push(listing("old", "Google", 60 * 60 * 24 * 30));
    etag++;
    const log = await runCheck("test");
    expect(log.newRoles).toBe(0);
  });

  it("refuses to run concurrently", async () => {
    const { kv } = await import("../src/lib/kv");
    await kv().set(KEYS.lock, 1, { ex: 60 });
    const log = await runCheck("test");
    expect(log.skipped).toBeTruthy();
  });

  it("sends a test alert even when feed:hot is empty", async () => {
    const { sendTestAlert } = await import("../src/lib/notify");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const logs = await sendTestAlert(
      {
        id: "sub1",
        name: "Alex",
        createdAt: Date.now(),
        manageToken: "a".repeat(32),
        prefs: { categories: ["Software"], hotOnly: true, watch: [] },
        channels: { discord: { webhookUrl: "https://discord.com/api/webhooks/123456789/abcdefghijklmnopqrstuvwxyz", verified: true } },
        paused: false,
        alertsSent: 0,
      },
      {},
    );
    expect(logs).toHaveLength(1);
    expect(logs[0].ok).toBe(true);
    expect(logs[0].channel).toBe("discord");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("delivers test alerts over ntfy.sh JSON API", async () => {
    const { sendTestAlert } = await import("../src/lib/notify");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "ntfy-1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const logs = await sendTestAlert(
      {
        id: "sub2",
        name: "Sam",
        createdAt: Date.now(),
        manageToken: "b".repeat(32),
        prefs: { categories: ["Software"], hotOnly: true, watch: [] },
        channels: { ntfy: { topic: "radar-test-topic", verified: true } },
        paused: false,
        alertsSent: 0,
      },
      {},
    );
    expect(logs).toHaveLength(1);
    expect(logs[0].ok).toBe(true);
    expect(logs[0].channel).toBe("ntfy");
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ntfy.sh");
    expect(JSON.parse(String(init.body)).topic).toBe("radar-test-topic");
  });

  it("discovers Instagram account from Meta Unified Login EAA token via /me/assigned_instagram_accounts", async () => {
    const { instagramMe } = await import("../src/lib/channels");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/me/assigned_instagram_accounts")) {
          return new Response(JSON.stringify({ data: [{ id: "17841473720707454", username: "internship_radar" }] }), {
            status: 200,
          });
        }
        return new Response("{}", { status: 404 });
      }),
    );
    const me = await instagramMe("EAA1234567890123456789012345");
    expect(me.user_id).toBe("17841473720707454");
    expect(me.username).toBe("internship_radar");
  });
});
