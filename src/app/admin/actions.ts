"use server";

import { revalidatePath } from "next/cache";
import { checkPassword, endAdminSession, rateLimit, requireAdmin, startAdminSession } from "@/lib/auth";
import { cleanInstagramToken, generateVapidKeys, instagramMe, telegramApi, verifyEmailLogin, verifyWhatsAppCloud } from "@/lib/channels";
import { runCheck } from "@/lib/checker";
import { readChannels, readPrefs, str } from "@/lib/forms";
import { sendTestAlert } from "@/lib/notify";
import { envLocked, getSettings, saveSettings, type Settings } from "@/lib/settings";
import { verifyAtsBoard } from "@/lib/sources/ats";
import { SOURCE_DEFINITIONS } from "@/lib/sources/boards";
import type { AtsKind } from "@/lib/types";
import {
  createSubscriber,
  deleteSubscriber,
  getSubscriber,
  InputError,
  markEmailVerified,
  saveSubscriber,
  sendPendingEmailVerifications,
} from "@/lib/subscribers";
import { connectTelegramBot } from "@/lib/telegram";
import type { FormState } from "../actions";

function fail(err: unknown): FormState {
  if (err instanceof InputError) return { ok: false, message: err.message };
  return { ok: false, message: err instanceof Error ? err.message : String(err) };
}

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  if (!(await rateLimit("admin-login", 8, 15 * 60))) return { ok: false, message: "Too many attempts. Wait 15 minutes." };
  if (!checkPassword(str(form, "password") ?? "")) return { ok: false, message: "That password isn't right." };
  await startAdminSession();
  revalidatePath("/admin");
  return { ok: true };
}

export async function logoutAction() {
  await endAdminSession();
  revalidatePath("/admin");
}

export async function runCheckAction(): Promise<FormState> {
  await requireAdmin();
  const log = await runCheck("admin", { force: true });
  revalidatePath("/admin");
  if (log.skipped) return { ok: false, message: log.skipped };
  if (log.error) return { ok: false, message: `Check failed: ${log.error}` };
  return {
    ok: true,
    message: log.baseline
      ? "First check done. Current listings are saved as the baseline; new ones from now on will alert."
      : `Check done: ${log.newRoles} new roles (${log.newHot} at top companies), ${log.alerts} subscribers alerted.`,
  };
}

type Section = "email" | "telegram" | "whatsapp" | "instagram";

function mergeSettings(current: Settings, patch: Partial<Settings>): Settings {
  const next: Settings = { ...current };
  for (const [k, v] of Object.entries(patch) as [keyof Settings, unknown][]) {
    if (v === undefined) continue;
    if (v === "" || v === null) delete next[k];
    else (next as Record<string, unknown>)[k] = v;
  }
  return next;
}

export async function sendPendingEmailsAction(): Promise<FormState> {
  await requireAdmin();
  try {
    const sent = await sendPendingEmailVerifications();
    revalidatePath("/admin");
    return sent
      ? { ok: true, message: `Sent ${sent} confirmation email${sent === 1 ? "" : "s"}.` }
      : { ok: false, message: "No pending email confirmations to send (or email isn't configured)." };
  } catch (err) {
    return fail(err);
  }
}

export async function generateVapidAction(): Promise<FormState> {
  await requireAdmin();
  try {
    if (envLocked("vapidPublicKey") || envLocked("vapidPrivateKey")) {
      return { ok: false, message: "VAPID keys are controlled by environment variables." };
    }
    const keys = generateVapidKeys();
    await saveSettings({ vapidPublicKey: keys.publicKey, vapidPrivateKey: keys.privateKey });
    revalidatePath("/admin");
    revalidatePath("/");
    return { ok: true, message: "Generated Web Push VAPID keys. Phone & browser push alerts are now live." };
  } catch (err) {
    return fail(err);
  }
}

const VALID_SOURCE_IDS = new Set(SOURCE_DEFINITIONS.map((s) => s.id));
const VALID_ATS_KINDS = new Set<AtsKind>(["greenhouse", "ashby", "lever", "smartrecruiters", "workday"]);

export async function toggleSourceAction(sourceId: string): Promise<FormState> {
  await requireAdmin();
  if (!VALID_SOURCE_IDS.has(sourceId)) return { ok: false, message: "Unknown source." };
  try {
    const settings = await getSettings();
    const disabled = new Set(settings.disabledSources ?? []);
    const willEnable = disabled.has(sourceId);
    if (willEnable) disabled.delete(sourceId);
    else disabled.add(sourceId);
    await saveSettings({ disabledSources: [...disabled] });
    revalidatePath("/admin");
    return { ok: true, message: `${willEnable ? "Enabled" : "Disabled"} ${sourceId}.` };
  } catch (err) {
    return fail(err);
  }
}

export async function addCustomBoardAction(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const kind = (str(form, "kind") ?? "").trim() as AtsKind;
  const company = (str(form, "company") ?? "").trim().slice(0, 80);
  const slug = (str(form, "slug") ?? "").trim().slice(0, 160);
  if (!VALID_ATS_KINDS.has(kind)) return { ok: false, message: "Choose a valid ATS provider." };
  if (!company || !slug) return { ok: false, message: "Enter both the company name and ATS slug." };
  try {
    const check = await verifyAtsBoard({ kind, company, slug });
    if (!check.ok) return { ok: false, message: check.detail };
    const settings = await getSettings();
    const existing = settings.customBoards ?? [];
    const next = [
      ...existing.filter((b) => !(b.kind === kind && b.slug.toLowerCase() === slug.toLowerCase())),
      { kind, company, slug },
    ];
    await saveSettings({ customBoards: next });
    revalidatePath("/admin");
    return {
      ok: true,
      message: `Added ${company} (${kind}: ${slug}, ${check.totalJobs} live jobs). It will be scraped on the next check.`,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function removeCustomBoardAction(kind: AtsKind, slug: string): Promise<FormState> {
  await requireAdmin();
  try {
    const settings = await getSettings();
    const next = (settings.customBoards ?? []).filter((b) => !(b.kind === kind && b.slug === slug));
    await saveSettings({ customBoards: next });
    revalidatePath("/admin");
    return { ok: true, message: `Removed ${slug}.` };
  } catch (err) {
    return fail(err);
  }
}

export async function saveChannelSettingsAction(section: Section, _prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const val = (k: string) => str(form, k)?.trim();
  // Blank secret fields keep the stored value; tick "remove" to clear a channel.
  const clear = form.get("clear") === "on";
  try {
    let patch: Partial<Settings> = {};
    let message = "Saved.";
    if (section === "email") {
      patch = clear
        ? { emailUser: "", emailPassword: "", smtpHost: "", smtpPort: "", emailFrom: "" }
        : { emailUser: val("emailUser"), emailPassword: val("emailPassword") || undefined, smtpHost: val("smtpHost") ?? "", smtpPort: val("smtpPort") ?? "", emailFrom: val("emailFrom") ?? "" };
      const merged = clear ? {} : mergeSettings(await getSettings(), patch);
      if (!clear) {
        // Test the login before saving, so a wrong app password shows up now, not at the first alert.
        const login = await verifyEmailLogin(merged);
        if (!login.ok) return { ok: false, message: login.detail };
      }
      await saveSettings(patch);
      if (!clear) {
        const notes = ["Saved. SMTP server accepted the login."];
        if (form.get("subscribeSelf") === "on" && merged.emailUser) {
          const address = merged.emailUser.toLowerCase();
          const existing = await markEmailVerified(address);
          const created = existing
            ? null
            : await createSubscriber("Admin", { email: address }, { categories: ["Software"], hotOnly: true }, { trustEmail: true }).catch(() => null);
          if (existing || created?.subscriber) notes.push(`${address} is subscribed to hot SWE alerts.`);
        }
        const pending = await sendPendingEmailVerifications();
        if (pending) notes.push(`Sent ${pending} confirmation email${pending === 1 ? "" : "s"} to people who signed up earlier.`);
        message = notes.join(" ");
      }
    }
    if (section === "telegram") {
      if (clear) {
        const { telegramBotToken } = await getSettings();
        if (telegramBotToken) await telegramApi(telegramBotToken, "deleteWebhook").catch(() => null);
        await saveSettings({ telegramBotToken: "", telegramBotUsername: "" });
      } else {
        const token = val("telegramBotToken") || (await getSettings()).telegramBotToken;
        if (!token) return { ok: false, message: "Paste the bot token from @BotFather." };
        const username = await connectTelegramBot(token);
        message = `Connected @${username}. The webhook points at this site.`;
      }
    }
    if (section === "whatsapp") {
      patch = clear
        ? { whatsappToken: "", whatsappPhoneNumberId: "", whatsappTemplate: "", whatsappTemplateLang: "" }
        : { whatsappToken: val("whatsappToken") || undefined, whatsappPhoneNumberId: val("whatsappPhoneNumberId"), whatsappTemplate: val("whatsappTemplate") ?? "", whatsappTemplateLang: val("whatsappTemplateLang") ?? "" };
      if (!clear) {
        const merged = mergeSettings(await getSettings(), patch);
        const check = await verifyWhatsAppCloud(merged);
        if (!check.ok) return { ok: false, message: check.detail };
        if (check.detail) message = `Connected WhatsApp Cloud (${check.detail}).`;
      }
      await saveSettings(patch);
    }
    if (section === "instagram") {
      if (clear) {
        await saveSettings({ instagramToken: "", instagramUserId: "", instagramUsername: "", instagramTokenRefreshedAt: 0 });
      } else {
        const raw = val("instagramToken") || (await getSettings()).instagramToken;
        if (!raw) return { ok: false, message: "Paste a long-lived Instagram access token." };
        const token = cleanInstagramToken(raw);
        const me = await instagramMe(token);
        await saveSettings({ instagramToken: token, instagramUserId: me.user_id || me.id, instagramUsername: me.username, instagramTokenRefreshedAt: Date.now() });
        message = `Connected @${me.username}. Hot SWE drops will be posted there.`;
      }
    }
    revalidatePath("/admin");
    revalidatePath("/");
    return { ok: true, message: clear ? "Removed." : message };
  } catch (err) {
    return fail(err);
  }
}

export async function saveCompaniesAction(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const extra = (str(form, "extraHotCompanies") ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 200);
  await saveSettings({ extraHotCompanies: [...new Set(extra)] });
  revalidatePath("/admin");
  return { ok: true, message: `Saved ${extra.length} extra companies. They apply from the next check.` };
}

export async function adminAddSubscriberAction(_prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  try {
    const { subscriber, reports } = await createSubscriber(str(form, "name") ?? "", readChannels(form), readPrefs(form), {
      trustEmail: form.get("trustEmail") === "on",
    });
    revalidatePath("/admin");
    return { ok: Boolean(subscriber), message: subscriber ? `Added ${subscriber.name}.` : undefined, reports };
  } catch (err) {
    return fail(err);
  }
}

export async function adminSubscriberAction(id: string, op: "test" | "pause" | "delete"): Promise<FormState> {
  await requireAdmin();
  const sub = await getSubscriber(id);
  if (!sub) return { ok: false, message: "Subscriber not found." };
  try {
    if (op === "delete") {
      await deleteSubscriber(sub);
      revalidatePath("/admin");
      return { ok: true, message: `Removed ${sub.name}.` };
    }
    if (op === "pause") {
      sub.paused = !sub.paused;
      await saveSubscriber(sub);
      revalidatePath("/admin");
      return { ok: true, message: sub.paused ? `Paused ${sub.name}.` : `Resumed ${sub.name}.` };
    }
    const logs = await sendTestAlert(sub, await getSettings());
    revalidatePath("/admin");
    if (!logs.length) return { ok: false, message: `${sub.name} has no confirmed channels.` };
    const failed = logs.filter((l) => !l.ok);
    return failed.length
      ? { ok: false, message: failed.map((l) => `${l.channel}: ${l.detail}`).join("; ") }
      : { ok: true, message: `Test sent to ${sub.name} via ${logs.map((l) => l.channel).join(", ")}.` };
  } catch (err) {
    return fail(err);
  }
}
