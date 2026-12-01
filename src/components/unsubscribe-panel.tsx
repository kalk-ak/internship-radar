"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import type { FormState } from "@/app/actions";
import type { ChannelName } from "@/lib/types";

const LABELS: Record<ChannelName | "all", string> = {
  push: "Push notifications",
  ntfy: "ntfy alerts",
  email: "Email alerts",
  telegram: "Telegram alerts",
  discord: "Discord alerts",
  whatsapp: "WhatsApp alerts",
  all: "all alerts",
};

export function UnsubscribeConfirm({
  name,
  channel,
  otherChannels,
  manageHref,
  onUnsubscribeOne,
  onUnsubscribeAll,
}: {
  name: string;
  channel: ChannelName | "all";
  otherChannels: ChannelName[];
  manageHref: string;
  onUnsubscribeOne: () => Promise<FormState>;
  onUnsubscribeAll: () => Promise<FormState>;
}) {
  const [state, setState] = useState<FormState | null>(null);
  const [deletedAll, setDeletedAll] = useState(false);
  const [pending, start] = useTransition();

  if (state?.ok) {
    return (
      <div className="space-y-5 rounded-2xl border border-rule bg-panel p-6 sm:p-8" role="status">
        <p className="font-head text-3xl font-bold">Done.</p>
        <p className="text-ink-soft">{state.message}</p>
        <div className="flex flex-wrap gap-3 pt-1">
          {!deletedAll && otherChannels.length > 0 && (
            <Link
              href={manageHref}
              className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-accent-ink hover:bg-accent-hover"
            >
              Manage remaining channels
            </Link>
          )}
          <Link
            href="/"
            className="rounded-lg border border-rule-strong px-4 py-2.5 text-sm font-semibold text-ink hover:border-ink-soft"
          >
            Back to Internship Radar
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 rounded-2xl border border-rule bg-panel p-6 sm:p-8">
      <div>
        <h1 className="font-head text-3xl font-bold sm:text-4xl">
          {channel === "all" ? `Unsubscribe from all alerts, ${name}?` : `Stop ${LABELS[channel]} for ${name}?`}
        </h1>
        <p className="mt-2 text-ink-soft">
          {channel === "all"
            ? "This will stop every channel and delete your subscription."
            : otherChannels.length > 0
              ? `Only ${LABELS[channel]} will be turned off. Your other channels (${otherChannels.map((c) => LABELS[c]).join(", ")}) will keep working.`
              : "This is your only connected channel, so turning it off will delete your subscription."}
        </p>
      </div>
      {state && !state.ok && state.message && (
        <p role="alert" className="rounded-lg bg-bad-wash px-4 py-3 text-sm font-medium text-bad">
          {state.message}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await onUnsubscribeOne();
              if (channel === "all" || otherChannels.length === 0) setDeletedAll(true);
              setState(res);
            })
          }
          className="rounded-xl bg-accent px-5 py-3 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
        >
          {pending ? "Updating…" : channel === "all" ? "Unsubscribe from everything" : `Stop ${LABELS[channel]}`}
        </button>
        {channel !== "all" && otherChannels.length > 0 && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await onUnsubscribeAll();
                setDeletedAll(true);
                setState(res);
              })
            }
            className="rounded-xl border border-bad/40 px-5 py-3 text-sm font-semibold text-bad hover:bg-bad-wash disabled:opacity-60"
          >
            Stop all channels
          </button>
        )}
        <Link
          href={manageHref}
          className="rounded-xl border border-rule-strong px-5 py-3 text-sm font-semibold text-ink hover:border-ink-soft"
        >
          Manage settings
        </Link>
      </div>
    </div>
  );
}

export function UnsubscribeLookupForm({
  action,
}: {
  action: (prev: FormState, form: FormData) => Promise<FormState>;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, { ok: false });
  return (
    <form action={formAction} className="space-y-4">
      <div>
        <label htmlFor="unsub-email" className="mb-1.5 block text-sm font-semibold">
          Email address
        </label>
        <input
          id="unsub-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@school.edu"
          className="w-full rounded-lg border border-rule-strong bg-paper px-3.5 py-2.5 text-[0.95rem] text-ink focus:border-accent focus:outline-none"
        />
      </div>
      {state.message && (
        <p role="status" className={`rounded-lg px-4 py-3 text-sm font-medium ${state.ok ? "bg-ok-wash text-ok" : "bg-bad-wash text-bad"}`}>
          {state.message}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="rounded-xl bg-accent px-5 py-2.5 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
      >
        {pending ? "Sending link…" : "Email me my unsubscribe link"}
      </button>
    </form>
  );
}
