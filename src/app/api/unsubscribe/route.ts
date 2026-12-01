import { NextResponse, type NextRequest } from "next/server";
import { getByManageToken, removeSubscriberChannel } from "@/lib/subscribers";
import { CHANNEL_NAMES, type ChannelName } from "@/lib/types";

const VALID_TARGETS = new Set<string>([...CHANNEL_NAMES, "all"]);

function parseChannel(raw: string | null): ChannelName | "all" {
  return raw && VALID_TARGETS.has(raw) ? (raw as ChannelName | "all") : "all";
}

/**
 * RFC 8058 One-Click Unsubscribe endpoint (used by Gmail & Apple Mail's native Unsubscribe button).
 * Mutates only on POST so email link scanners pre-fetching GET URLs can't accidentally unsubscribe users.
 */
export async function POST(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const channel = parseChannel(request.nextUrl.searchParams.get("channel") ?? "email");
  const sub = await getByManageToken(token);
  if (!sub) {
    // Idempotent 200 per RFC 8058 if already unsubscribed.
    return Response.json({ ok: true, alreadyUnsubscribed: true });
  }
  const result = await removeSubscriberChannel(sub, channel);
  return Response.json({ ok: true, channel, ...result });
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const channel = parseChannel(request.nextUrl.searchParams.get("channel"));
  const target = new URL("/unsubscribe", request.url);
  if (token) target.searchParams.set("token", token);
  target.searchParams.set("channel", channel);
  return NextResponse.redirect(target);
}
