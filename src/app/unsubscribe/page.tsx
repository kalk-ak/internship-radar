import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { requestUnsubscribeEmailAction, unsubscribeChannelAction } from "@/app/actions";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { UnsubscribeConfirm, UnsubscribeLookupForm } from "@/components/unsubscribe-panel";
import { getByManageToken } from "@/lib/subscribers";
import { CHANNEL_NAMES, type ChannelName } from "@/lib/types";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false } };

const VALID = new Set<string>([...CHANNEL_NAMES, "all"]);

async function UnsubscribeContent({ searchParams }: PageProps<"/unsubscribe">) {
  await connection();
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const rawChannel = typeof sp.channel === "string" ? sp.channel : "all";
  const channel = (VALID.has(rawChannel) ? rawChannel : "all") as ChannelName | "all";

  if (token) {
    const sub = await getByManageToken(token);
    if (!sub) {
      return (
        <div className="max-w-xl space-y-4 rounded-2xl border border-rule bg-panel p-6 sm:p-8">
          <h1 className="font-head text-3xl font-bold">Already unsubscribed.</h1>
          <p className="text-ink-soft">
            We couldn&apos;t find an active subscription for this link, so no further alerts will be sent.
          </p>
          <Link href="/" className="inline-block rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink hover:bg-accent-hover">
            Back to Internship Radar
          </Link>
        </div>
      );
    }

    const activeChannels = Object.keys(sub.channels) as ChannelName[];
    const otherChannels = channel === "all" ? [] : activeChannels.filter((c) => c !== channel);

    return (
      <div className="max-w-2xl">
        <UnsubscribeConfirm
          name={sub.name}
          channel={channel}
          otherChannels={otherChannels}
          manageHref={`/manage/${token}`}
          onUnsubscribeOne={unsubscribeChannelAction.bind(null, token, channel)}
          onUnsubscribeAll={unsubscribeChannelAction.bind(null, token, "all")}
        />
      </div>
    );
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <div className="space-y-4 rounded-2xl border border-rule bg-panel p-6 sm:p-8">
        <h1 className="font-head text-3xl font-bold sm:text-4xl">Unsubscribe or manage alerts</h1>
        <p className="text-ink-soft">
          Lost your manage link? Enter your email address and we&apos;ll send a one-click link to turn off email alerts or edit any channel.
        </p>
        <UnsubscribeLookupForm action={requestUnsubscribeEmailAction} />
      </div>
      <div className="space-y-4 rounded-2xl border border-rule bg-panel p-6 sm:p-8 text-sm text-ink-soft">
        <h2 className="text-base font-semibold text-ink">Quick unsubscribe by channel</h2>
        <ul className="space-y-2.5">
          <li><strong className="text-ink">Email:</strong> Click <em>Unsubscribe</em> at the top of Gmail/Apple Mail or at the bottom of any alert email.</li>
          <li><strong className="text-ink">Telegram:</strong> Send <code>/stop</code> to the bot (or <code>/stopall</code> to stop every channel).</li>
          <li><strong className="text-ink">WhatsApp:</strong> Reply <code>STOP</code> (Meta Cloud) or tap the Stop link in any alert message.</li>
          <li><strong className="text-ink">Discord:</strong> Click <em>Stop Discord alerts</em> in any alert message, or delete the webhook in your server.</li>
          <li><strong className="text-ink">ntfy.sh:</strong> Tap <em>Stop ntfy</em> on any notification, or unsubscribe from the topic in the ntfy app.</li>
          <li><strong className="text-ink">Browser / Phone Push:</strong> Open your manage link to turn off Push, or disable notifications in browser/site settings.</li>
        </ul>
      </div>
    </div>
  );
}

export default function UnsubscribePage(props: PageProps<"/unsubscribe">) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto max-w-6xl px-4 pb-20 pt-10 sm:px-6">
        <Suspense fallback={<div className="h-72 animate-pulse rounded-xl bg-wash motion-reduce:animate-none" />}>
          <UnsubscribeContent {...props} />
        </Suspense>
      </main>
      <SiteFooter />
    </>
  );
}
