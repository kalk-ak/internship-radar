import { NextResponse, type NextRequest } from "next/server";
import { sendWhatsAppReply, whatsappWebhookVerifyToken } from "@/lib/channels";
import { safeEqual } from "@/lib/crypto";
import { appUrl } from "@/lib/env";
import { getSettings } from "@/lib/settings";
import { unlinkWhatsAppPhone } from "@/lib/subscribers";

/** Meta WhatsApp Cloud API webhook verification handshake. */
export async function GET(request: NextRequest) {
  const mode = request.nextUrl.searchParams.get("hub.mode");
  const token = request.nextUrl.searchParams.get("hub.verify_token") ?? "";
  const challenge = request.nextUrl.searchParams.get("hub.challenge") ?? "";
  if (mode === "subscribe" && safeEqual(token, whatsappWebhookVerifyToken())) {
    return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return Response.json({ error: "Forbidden" }, { status: 403 });
}

const STOP_RE = /^\s*(stop|unsubscribe|cancel|end|quit|opt\s*out)\s*$/i;

interface WhatsAppWebhookBody {
  entry?: {
    changes?: {
      value?: {
        messages?: {
          from?: string;
          type?: string;
          text?: { body?: string };
        }[];
      };
    }[];
  }[];
}

/** Handles incoming WhatsApp STOP / UNSUBSCRIBE replies so users can opt out by texting STOP. */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as WhatsAppWebhookBody;
    const settings = await getSettings();
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const msg of change.value?.messages ?? []) {
          const text = msg.text?.body;
          if (!msg.from || !text || !STOP_RE.test(text)) continue;
          const removed = await unlinkWhatsAppPhone(msg.from);
          await sendWhatsAppReply(
            settings,
            `+${msg.from.replace(/^\+/, "")}`,
            removed > 0
              ? `🔕 WhatsApp alerts are now off. You can re-enable them anytime at ${appUrl()}`
              : `This number isn't subscribed to WhatsApp alerts on Internship Radar.`,
          );
        }
      }
    }
  } catch (err) {
    // Always return 200 so Meta doesn't retry malformed payloads forever.
    console.error("WhatsApp webhook error", err);
  }
  return Response.json({ ok: true });
}
