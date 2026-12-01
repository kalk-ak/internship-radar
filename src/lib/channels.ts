import nodemailer from "nodemailer";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { hmac } from "./crypto";
import { appUrl } from "./env";
import type { Settings } from "./settings";
import type { PushSubscriptionData } from "./types";

export type SendResult = { ok: true; detail?: string } | { ok: false; detail: string; expired?: boolean };

const TIMEOUT_MS = 15_000;

async function http(url: string, init: RequestInit = {}) {
  return fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
}

async function failure(res: Response, label: string): Promise<SendResult> {
  const body = (await res.text().catch(() => "")).slice(0, 300);
  return { ok: false, detail: `${label} ${res.status}: ${body}` };
}

function errorResult(err: unknown): SendResult {
  return { ok: false, detail: err instanceof Error ? err.message : String(err) };
}

/* -------------------------------------------------------------- web push */

export interface WebPushPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}

export function isValidPushSubscription(raw: unknown): raw is PushSubscriptionData {
  if (!raw || typeof raw !== "object") return false;
  const sub = raw as Record<string, unknown>;
  if (typeof sub.endpoint !== "string" || !/^https:\/\/.{10,2000}$/.test(sub.endpoint)) return false;
  const keys = sub.keys as Record<string, unknown> | undefined;
  return Boolean(keys && typeof keys.p256dh === "string" && keys.p256dh.length > 10 && typeof keys.auth === "string" && keys.auth.length > 10);
}

export function generateVapidKeys() {
  return generateVAPIDKeys();
}

export async function sendWebPush(settings: Settings, subscription: PushSubscriptionData, payload: WebPushPayload): Promise<SendResult> {
  if (!settings.vapidPublicKey || !settings.vapidPrivateKey) {
    return { ok: false, detail: "Web Push VAPID keys are not configured" };
  }
  const subject = process.env.VAPID_SUBJECT || (settings.emailUser ? `mailto:${settings.emailUser}` : appUrl());
  try {
    await sendNotification(subscription, JSON.stringify(payload), {
      TTL: 60 * 60,
      vapidDetails: {
        subject,
        publicKey: settings.vapidPublicKey,
        privateKey: settings.vapidPrivateKey,
      },
    });
    return { ok: true };
  } catch (err) {
    const statusCode = (err as { statusCode?: number })?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      return { ok: false, detail: `Push subscription expired (${statusCode})`, expired: true };
    }
    return errorResult(err);
  }
}

/* ------------------------------------------------------------------ ntfy */

const NTFY_TOPIC = /^[A-Za-z0-9_-]{4,64}$/;

export function normalizeNtfyTopic(input: string): string | null {
  const trimmed = input
    .trim()
    .replace(/^https?:\/\/(?:www\.)?ntfy\.sh\//i, "")
    .replace(/^ntfy:\/\/ntfy\.sh\//i, "")
    .replace(/^ntfy\.sh\//i, "")
    .replace(/^\/+|\/+$/g, "");
  return NTFY_TOPIC.test(trimmed) ? trimmed : null;
}

export interface NtfyPayload {
  title: string;
  message: string;
  click?: string;
  priority?: 1 | 2 | 3 | 4 | 5;
  tags?: string[];
  actions?: { action: "view"; label: string; url: string }[];
}

/** Free instant iOS/Android push notifications via ntfy.sh (JSON publish API supports UTF-8 & action buttons). */
export async function sendNtfy(topic: string, payload: NtfyPayload): Promise<SendResult> {
  const cleanTopic = normalizeNtfyTopic(topic);
  if (!cleanTopic) return { ok: false, detail: "Invalid ntfy topic name (use 4-64 letters, numbers, - or _)" };
  const base = (process.env.NTFY_BASE_URL || "https://ntfy.sh").replace(/\/+$/, "");
  try {
    const res = await http(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        topic: cleanTopic,
        title: payload.title,
        message: payload.message,
        priority: payload.priority ?? 3,
        tags: payload.tags,
        click: payload.click,
        actions: payload.actions,
      }),
    });
    return res.ok ? { ok: true } : failure(res, "ntfy");
  } catch (err) {
    return errorResult(err);
  }
}

/* ----------------------------------------------------------------- email */

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl?: string;
}

function mailTransport(settings: Settings) {
  const port = Number(settings.smtpPort || 465);
  return nodemailer.createTransport({
    host: settings.smtpHost || "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user: settings.emailUser, pass: (settings.emailPassword ?? "").replace(/\s+/g, "") },
  });
}

/** Logs in to the SMTP server without sending anything, to catch a wrong app password on save. */
export async function verifyEmailLogin(settings: Settings): Promise<SendResult> {
  if (!settings.emailUser || !settings.emailPassword) return { ok: false, detail: "Enter both the Gmail address and the app password." };
  try {
    await mailTransport(settings).verify();
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      detail: /535|Username and Password not accepted|BadCredentials/i.test(msg)
        ? "Gmail rejected the login. Check the address, and use an app password (not your normal password)."
        : msg,
    };
  }
}

export async function sendEmail(settings: Settings, msg: EmailMessage): Promise<SendResult> {
  if (!settings.emailUser || !settings.emailPassword) return { ok: false, detail: "Email sending is not configured" };
  try {
    const transport = mailTransport(settings);
    const info = await transport.sendMail({
      from: settings.emailFrom || `Internship Radar <${settings.emailUser}>`,
      to: msg.to,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      headers: msg.unsubscribeUrl
        ? {
            "List-Unsubscribe": `<${msg.unsubscribeUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          }
        : undefined,
    });
    return { ok: true, detail: info.messageId };
  } catch (err) {
    return errorResult(err);
  }
}

/* -------------------------------------------------------------- telegram */

export async function telegramApi<T = unknown>(token: string, method: string, body?: unknown): Promise<T> {
  const res = await http(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description ?? res.status}`);
  return json.result as T;
}

export async function sendTelegram(settings: Settings, chatId: number, html: string): Promise<SendResult> {
  if (!settings.telegramBotToken) return { ok: false, detail: "Telegram bot is not configured" };
  try {
    await telegramApi(settings.telegramBotToken, "sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
    return { ok: true };
  } catch (err) {
    return errorResult(err);
  }
}

/* --------------------------------------------------------------- discord */

const DISCORD_WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,30}\/[\w-]{20,120}$/;

export function isDiscordWebhook(url: string) {
  return DISCORD_WEBHOOK.test(url.trim());
}

export async function sendDiscord(webhookUrl: string, payload: unknown): Promise<SendResult> {
  if (!isDiscordWebhook(webhookUrl)) return { ok: false, detail: "Invalid Discord webhook URL" };
  try {
    const res = await http(`${webhookUrl}?wait=true`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok ? { ok: true } : failure(res, "Discord");
  } catch (err) {
    return errorResult(err);
  }
}

/* -------------------------------------------------------------- whatsapp */

export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[^\d+]/g, "");
  const e164 = digits.startsWith("+") ? digits : `+${digits}`;
  return /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : null;
}

/** Validates Meta WhatsApp Cloud API credentials without sending a message. */
export async function verifyWhatsAppCloud(settings: Settings): Promise<SendResult> {
  if (!settings.whatsappToken || !settings.whatsappPhoneNumberId) {
    return { ok: false, detail: "Enter both the access token and the phone number ID." };
  }
  try {
    const res = await http(
      `https://graph.facebook.com/v23.0/${encodeURIComponent(settings.whatsappPhoneNumberId)}?fields=display_phone_number,verified_name`,
      { headers: { Authorization: `Bearer ${settings.whatsappToken}` } },
    );
    if (!res.ok) return failure(res, "WhatsApp Cloud");
    const info = (await res.json()) as { display_phone_number?: string; verified_name?: string };
    return { ok: true, detail: info.display_phone_number || info.verified_name };
  } catch (err) {
    return errorResult(err);
  }
}

/** Deterministic verify token for Meta WhatsApp Cloud API webhook setup (handles STOP replies). */
export function whatsappWebhookVerifyToken() {
  return hmac("whatsapp-webhook", "whatsapp").slice(0, 40);
}

/** Sends a plain WhatsApp Cloud text reply (works within the 24h window, e.g. confirming STOP). */
export async function sendWhatsAppReply(settings: Settings, phone: string, text: string): Promise<SendResult> {
  if (!settings.whatsappToken || !settings.whatsappPhoneNumberId) {
    return { ok: false, detail: "WhatsApp Cloud API is not configured" };
  }
  try {
    const res = await http(`https://graph.facebook.com/v23.0/${settings.whatsappPhoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${settings.whatsappToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: phone.replace("+", ""),
        type: "text",
        text: { body: text.slice(0, 4096) },
      }),
    });
    return res.ok ? { ok: true } : failure(res, "WhatsApp Cloud");
  } catch (err) {
    return errorResult(err);
  }
}

/** Official Meta WhatsApp Cloud API. Uses a template when configured (required outside the 24h window). */
export async function sendWhatsAppCloud(
  settings: Settings,
  phone: string,
  text: string,
  templateParams: string[],
): Promise<SendResult> {
  if (!settings.whatsappToken || !settings.whatsappPhoneNumberId) {
    return { ok: false, detail: "WhatsApp Cloud API is not configured" };
  }
  const body = settings.whatsappTemplate
    ? {
        messaging_product: "whatsapp",
        to: phone.replace("+", ""),
        type: "template",
        template: {
          name: settings.whatsappTemplate,
          language: { code: settings.whatsappTemplateLang || "en_US" },
          components:
            settings.whatsappTemplate === "hello_world"
              ? undefined
              : [{ type: "body", parameters: templateParams.map((t) => ({ type: "text", text: t })) }],
        },
      }
    : { messaging_product: "whatsapp", to: phone.replace("+", ""), type: "text", text: { body: text.slice(0, 4096) } };
  try {
    const res = await http(`https://graph.facebook.com/v23.0/${settings.whatsappPhoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${settings.whatsappToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? { ok: true } : failure(res, "WhatsApp Cloud");
  } catch (err) {
    return errorResult(err);
  }
}

/** CallMeBot: free, unofficial. Each recipient gets their own API key. */
export async function sendCallMeBot(phone: string, apiKey: string, text: string): Promise<SendResult> {
  const url = new URL("https://api.callmebot.com/whatsapp.php");
  url.searchParams.set("phone", phone);
  url.searchParams.set("text", text.slice(0, 1500));
  url.searchParams.set("apikey", apiKey);
  try {
    const res = await http(url.toString());
    const body = await res.text();
    const delivered = /queued|sent/i.test(body);
    const rejected = /error|invalid|not\s+(valid|allowed|registered)/i.test(body);
    if (!res.ok || (rejected && !delivered)) {
      return { ok: false, detail: `CallMeBot ${res.status}: ${body.replace(/<[^>]+>/g, " ").trim().slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err) {
    return errorResult(err);
  }
}

/* ------------------------------------------------------------- instagram */

const IG_API = "https://graph.instagram.com/v23.0";
const FB_API = "https://graph.facebook.com/v23.0";

export function cleanInstagramToken(raw: string): string {
  return raw
    .trim()
    .replace(/^bearer\s+/i, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, "");
}

function instagramBase(token: string) {
  return token.startsWith("EAA") ? FB_API : IG_API;
}

export async function instagramMe(rawToken: string) {
  const token = cleanInstagramToken(rawToken);
  if (!/^(?:IG|EA)[A-Za-z0-9._-]{20,}$/.test(token)) {
    throw new Error(
      "That doesn't look like an Instagram access token. Instagram Login tokens start with IGAA… and Facebook Graph tokens start with EAA… — make sure you copied the generated access token (not the App ID or App Secret).",
    );
  }
  if (token.startsWith("EAA")) {
    // Support Meta Instagram API (Unified Login) & Business System User / Page tokens (EAA...) via graph.facebook.com.
    // 1. Unified Login / System User token: assigned Instagram accounts directly (no Facebook Page required).
    const assignedRes = await http(`${FB_API}/me/assigned_instagram_accounts?fields=id,username`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (assignedRes.ok) {
      const assigned = (await assignedRes.json()) as { data?: { id: string; username?: string }[] };
      const ig = assigned.data?.find((a) => a.id);
      if (ig) return { user_id: ig.id, id: ig.id, username: ig.username || ig.id };
    }

    // 2. Classic Facebook Login token: list Pages with connected Instagram Business Accounts.
    const pagesRes = await http(`${FB_API}/me/accounts?fields=name,instagram_business_account{id,username}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (pagesRes.ok) {
      const pages = (await pagesRes.json()) as {
        data?: { name?: string; instagram_business_account?: { id: string; username?: string } }[];
      };
      const ig = pages.data?.find((p) => p.instagram_business_account?.id)?.instagram_business_account;
      if (ig) return { user_id: ig.id, id: ig.id, username: ig.username || ig.id };
    }

    // 3. Page token directly: check instagram_business_account on /me.
    const direct = await http(`${FB_API}/me?fields=id,name,instagram_business_account{id,username}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (direct.ok) {
      const directData = (await direct.json()) as { instagram_business_account?: { id: string; username?: string } };
      if (directData.instagram_business_account?.id) {
        const ig = directData.instagram_business_account;
        return { user_id: ig.id, id: ig.id, username: ig.username || ig.id };
      }
    }

    if (!assignedRes.ok && !pagesRes.ok && !direct.ok) {
      const errBody =
        (await assignedRes.text().catch(() => "")) ||
        (await pagesRes.text().catch(() => "")) ||
        (await direct.text().catch(() => ""));
      throw new Error(`Facebook Graph API rejected this EAA… token: ${errBody.slice(0, 220)}`);
    }

    throw new Error(
      "Your Meta (EAA…) token is valid, but no Instagram account was found on it. Assign your Instagram account under Instagram → API setup with Facebook login → Generate access tokens (or System Users → Assign Assets).",
    );
  }

  const res = await http(`${IG_API}/me?fields=user_id,username&access_token=${encodeURIComponent(token)}`);
  if (!res.ok) {
    const body = (await res.text()).slice(0, 220);
    if (/Cannot parse access token/i.test(body)) {
      throw new Error(
        "Meta could not parse that Instagram token (code 190). Make sure the full IGAA… token was copied without truncation, from Meta Dashboard → Instagram → API setup with Instagram login → Generate token.",
      );
    }
    throw new Error(`Instagram /me ${res.status}: ${body}`);
  }
  return (await res.json()) as { user_id: string; username: string; id: string };
}

export async function refreshInstagramToken(rawToken: string) {
  const token = cleanInstagramToken(rawToken);
  const res = await http(
    `https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(token)}`,
  );
  if (!res.ok) throw new Error(`Instagram token refresh ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { access_token: string; expires_in: number };
}

/** Publishes a single-image feed post. `imageUrl` must be a public JPEG. */
export async function postInstagram(settings: Settings, imageUrl: string, caption: string): Promise<SendResult> {
  const rawToken = settings.instagramToken;
  if (!rawToken) return { ok: false, detail: "Instagram is not configured" };
  const token = cleanInstagramToken(rawToken);
  const base = instagramBase(token);
  try {
    const me = settings.instagramUserId ? null : await instagramMe(token);
    const userId = settings.instagramUserId || me?.user_id || me?.id;
    if (!userId) return { ok: false, detail: "Could not determine Instagram user ID" };
    const create = await http(`${base}/${userId}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ image_url: imageUrl, caption }),
    });
    if (!create.ok) return failure(create, "Instagram create");
    const { id: creationId } = (await create.json()) as { id: string };

    // Containers are usually ready quickly for images; poll until FINISHED.
    for (let i = 0; i < 8; i++) {
      const status = await http(`${base}/${creationId}?fields=status_code`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!status.ok) return failure(status, "Instagram status");
      const { status_code } = (await status.json()) as { status_code?: string };
      if (status_code === "FINISHED" || !status_code) break;
      if (status_code === "ERROR" || status_code === "EXPIRED") {
        return { ok: false, detail: `Instagram media container ${status_code.toLowerCase()}` };
      }
      if (i === 7) return { ok: false, detail: "Instagram image processing timed out" };
      await new Promise((r) => setTimeout(r, 1500));
    }

    const publish = await http(`${base}/${userId}/media_publish`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ creation_id: creationId }),
    });
    if (!publish.ok) return failure(publish, "Instagram publish");
    const { id } = (await publish.json()) as { id: string };
    return { ok: true, detail: id };
  } catch (err) {
    return errorResult(err);
  }
}
