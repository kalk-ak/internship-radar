import { groupByCompany } from "./match";
import type { Alert, Role } from "./types";

export function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function locationLabel(role: Role) {
  if (role.locations.length === 0) return "Location TBD";
  if (role.locations.length === 1) return role.locations[0];
  return `${role.locations[0]} +${role.locations.length - 1}`;
}

export function termLabel(role: Role) {
  return role.terms.length ? role.terms.join(", ") : "";
}

function sponsorshipNote(role: Role) {
  if (role.sponsorship === "Does Not Offer Sponsorship") return "no sponsorship";
  if (role.sponsorship === "U.S. Citizenship is Required") return "US citizens only";
  return "";
}

function details(role: Role) {
  return [locationLabel(role), termLabel(role), sponsorshipNote(role)].filter(Boolean).join(" · ");
}

function limitRoles(alert: Alert, max: number) {
  return { shown: alert.roles.slice(0, max), hidden: Math.max(0, alert.roles.length - max) };
}

/** Plain text (WhatsApp / Email text fallback). */
export function plainText(alert: Alert, links: { manage?: string; unsubscribe?: string; board: string }, max = 8) {
  const { shown, hidden } = limitRoles(alert, max);
  const lines = [`*${alert.headline}*`, ""];
  for (const [company, roles] of groupByCompany(shown)) {
    lines.push(`${roles[0].hot ? "🔥 " : ""}${company}`);
    for (const r of roles) lines.push(`• ${r.title} (${details(r)})`, `  ${r.url}`);
    lines.push("");
  }
  if (hidden) lines.push(`+${hidden} more on ${links.board}`, "");
  if (links.unsubscribe) lines.push(`Unsubscribe: ${links.unsubscribe}`);
  if (links.manage) lines.push(`Manage alerts: ${links.manage}`);
  return lines.join("\n").trim();
}

/** Telegram HTML parse mode, capped below the 4096 char message limit. */
export function telegramHtml(alert: Alert, links: { manage?: string; board: string }) {
  let max = 15;
  for (;;) {
    const { shown, hidden } = limitRoles(alert, max);
    const parts = [`<b>${escapeHtml(alert.headline)}</b>`, ""];
    for (const [company, roles] of groupByCompany(shown)) {
      parts.push(`<b>${roles[0].hot ? "🔥 " : ""}${escapeHtml(company)}</b>`);
      for (const r of roles) {
        parts.push(`• <a href="${escapeHtml(r.url)}">${escapeHtml(r.title)}</a>\n   <i>${escapeHtml(details(r))}</i>`);
      }
      parts.push("");
    }
    if (hidden) parts.push(`<a href="${escapeHtml(links.board)}">+${hidden} more roles</a>`);
    if (links.manage) {
      parts.push(`<a href="${escapeHtml(links.manage)}">Manage alerts</a> · Send /stop to stop Telegram or /stopall for all channels`);
    }
    const text = parts.join("\n").trim();
    if (text.length < 4000 || max <= 3) return text;
    max -= 3;
  }
}

/** Discord webhook payload with one embed per company (max 10 embeds, <= 6000 total chars). */
export function discordPayload(alert: Alert, links: { manage?: string; unsubscribe?: string; board: string }) {
  const MAX_EMBED_CHARS = 5500;
  const groups = [...groupByCompany(alert.roles).entries()];
  const embeds: {
    title: string;
    color: number;
    fields: { name: string; value: string }[];
    timestamp: string;
  }[] = [];
  let totalChars = 0;
  let shownRoles = 0;

  for (const [company, roles] of groups.slice(0, 9)) {
    const title = `${roles[0].hot ? "🔥 " : ""}${company}`.slice(0, 256);
    if (totalChars + title.length > MAX_EMBED_CHARS) break;
    const fields: { name: string; value: string }[] = [];
    let embedChars = title.length;
    for (const r of roles.slice(0, 20)) {
      const name = r.title.slice(0, 256);
      const value = `${details(r)}\n[Apply →](${r.url})`.slice(0, 1024);
      if (totalChars + embedChars + name.length + value.length > MAX_EMBED_CHARS) break;
      fields.push({ name, value });
      embedChars += name.length + value.length;
    }
    if (!fields.length) break;
    embeds.push({
      title,
      color: roles[0].hot ? 0xff5a1f : 0x5865f2,
      fields,
      timestamp: new Date(roles[0].postedAt).toISOString(),
    });
    totalChars += embedChars;
    shownRoles += fields.length;
  }

  const hiddenRoles = Math.max(0, alert.roles.length - shownRoles);
  const footer = [
    hiddenRoles > 0 ? `+${hiddenRoles} more on the board (${links.board})` : "",
    links.manage ? `[Manage alerts](${links.manage})` : "",
    links.unsubscribe ? `[Stop Discord alerts](${links.unsubscribe})` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    username: "Internship Radar",
    content: `**${alert.headline}**${footer ? `\n${footer}` : ""}`.slice(0, 2000),
    embeds,
    allowed_mentions: { parse: [] },
  };
}

/** Email subject + HTML + text bodies. Inline styles only (email clients). */
export function emailContent(alert: Alert, links: { manage?: string; unsubscribe?: string; unsubscribeAll?: string; board: string }) {
  const { shown, hidden } = limitRoles(alert, 40);
  const sections = [...groupByCompany(shown).entries()]
    .map(([company, roles]) => {
      const rows = roles
        .map(
          (r) => `
        <tr>
          <td style="padding:12px 0;border-top:1px solid #ece7df;">
            <div style="font-size:15px;font-weight:600;color:#1b1813;">${escapeHtml(r.title)}</div>
            <div style="font-size:13px;color:#6b6358;margin-top:2px;">${escapeHtml(details(r))}</div>
          </td>
          <td style="padding:12px 0 12px 12px;border-top:1px solid #ece7df;text-align:right;white-space:nowrap;">
            <a href="${escapeHtml(r.url)}" style="display:inline-block;background:#1b1813;color:#fff8ef;text-decoration:none;font-size:13px;font-weight:600;padding:8px 14px;border-radius:8px;">Apply</a>
          </td>
        </tr>`,
        )
        .join("");
      return `
      <div style="margin:0 0 20px;padding:18px 20px;background:#ffffff;border:1px solid #ece7df;border-radius:14px;">
        <div style="font-size:18px;font-weight:700;color:#1b1813;margin-bottom:4px;">${roles[0].hot ? "🔥 " : ""}${escapeHtml(company)}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rows}</table>
      </div>`;
    })
    .join("");

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f6f2ec;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:620px;margin:0 auto;padding:28px 16px;">
    <div style="font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#b45309;font-weight:700;">Internship Radar</div>
    <h1 style="font-size:24px;line-height:1.25;color:#1b1813;margin:8px 0 20px;">${escapeHtml(alert.headline)}</h1>
    ${sections}
    ${hidden ? `<p style="font-size:14px;color:#1b1813;"><a href="${escapeHtml(links.board)}" style="color:#b45309;">See ${hidden} more roles on the board →</a></p>` : ""}
    <p style="font-size:12px;color:#8a8175;margin-top:28px;line-height:1.6;">
      Don&apos;t want these emails?
      ${[
        links.unsubscribe ? `<a href="${escapeHtml(links.unsubscribe)}" style="color:#8a8175;text-decoration:underline;">Unsubscribe from email</a>` : "",
        links.manage ? `<a href="${escapeHtml(links.manage)}" style="color:#8a8175;">Manage alerts</a>` : "",
        links.unsubscribeAll ? `<a href="${escapeHtml(links.unsubscribeAll)}" style="color:#8a8175;">Unsubscribe from all channels</a>` : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    </p>
  </div>
</body></html>`;

  return { subject: alert.headline, html, text: plainText(alert, links, 40) };
}

/** Single-line parameter values for WhatsApp templates (no newlines/tabs or 5+ consecutive spaces). */
function cleanTemplateParam(value: string, max: number) {
  return value.replace(/[\r\n\t]+/g, " ").replace(/ {5,}/g, "    ").trim().slice(0, max);
}

export function templateParams(alert: Alert, board: string): string[] {
  const summary = alert.roles
    .slice(0, 5)
    .map((r) => `${r.company}: ${r.title} (${locationLabel(r)})`)
    .join(" | ");
  const more = alert.roles.length > 5 ? ` | +${alert.roles.length - 5} more` : "";
  return [
    cleanTemplateParam(alert.headline, 300),
    cleanTemplateParam(`${summary}${more} (Reply STOP to unsubscribe)`, 900),
    cleanTemplateParam(alert.roles.length === 1 ? alert.roles[0].url : board, 500),
  ];
}

/** Web Push notification payload (concise mobile/desktop OS push). */
export function webPushPayload(alert: Alert, links: { manage?: string; board: string }) {
  const { shown, hidden } = limitRoles(alert, 3);
  const lines = shown.map((r) => `${r.company}: ${r.title} (${locationLabel(r)})`);
  if (hidden) lines.push(`+${hidden} more roles`);
  return {
    title: alert.headline.slice(0, 120),
    body: lines.join("\n").slice(0, 240),
    url: alert.roles.length === 1 ? alert.roles[0].url : links.board,
    tag: `ir-${alert.companies.slice(0, 2).join("-").toLowerCase().replace(/[^a-z0-9-]+/g, "") || "alert"}`,
  };
}

/** ntfy.sh mobile push payload with tappable Apply, Manage, and Unsubscribe actions. */
export function ntfyPayload(alert: Alert, links: { manage?: string; unsubscribe?: string; board: string }) {
  const { shown, hidden } = limitRoles(alert, 5);
  const lines = shown.map((r) => `• ${r.company}: ${r.title} (${details(r)})`);
  if (hidden) lines.push(`+${hidden} more roles on the board`);
  if (links.unsubscribe) lines.push("", "Tap 'Stop ntfy' below to unsubscribe.");
  const isHot = alert.roles.some((r) => r.hot);
  const primaryUrl = alert.roles.length === 1 ? alert.roles[0].url : links.board;
  const actions: { action: "view"; label: string; url: string }[] = [
    { action: "view", label: alert.roles.length === 1 ? "Apply now" : "Open roles", url: primaryUrl },
  ];
  if (links.manage) actions.push({ action: "view", label: "Manage", url: links.manage });
  if (links.unsubscribe) actions.push({ action: "view", label: "Stop ntfy", url: links.unsubscribe });
  return {
    title: alert.headline.slice(0, 140),
    message: lines.join("\n").slice(0, 1500),
    click: primaryUrl,
    priority: (isHot ? 4 : 3) as 3 | 4,
    tags: isHot ? ["fire", "briefcase"] : ["briefcase"],
    actions,
  };
}

/** Instagram caption (links are not clickable on IG, so keep it scannable). */
export function instagramCaption(company: string, roles: Role[], board: string) {
  const lines = [
    `🔥 ${company} just opened ${roles.length} internship role${roles.length === 1 ? "" : "s"}`,
    "",
    ...roles.slice(0, 10).map((r) => `• ${r.title} — ${details(r)}`),
    "",
    `Apply fast. Full list + free alerts: ${board.replace(/^https?:\/\//, "")}`,
    "",
    "#internship #swe #softwareengineering #techinternships #cscareers #summerinternship",
  ];
  return lines.join("\n").slice(0, 2100);
}
