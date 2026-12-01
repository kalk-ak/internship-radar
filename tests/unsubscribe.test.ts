import { beforeEach, describe, expect, it } from "vitest";
import { MemoryKV, setKV } from "../src/lib/kv";
import {
  createSubscriber,
  getByManageToken,
  getSubscriber,
  removeSubscriberChannel,
  unlinkWhatsAppPhone,
} from "../src/lib/subscribers";

beforeEach(() => {
  setKV(new MemoryKV());
});

describe("per-channel unsubscribe", () => {
  it("removes only the selected channel when other channels remain", async () => {
    const { subscriber } = await createSubscriber(
      "Alex",
      { email: "alex@example.com", telegram: true },
      { categories: ["Software"], hotOnly: true },
      { trustEmail: true },
    );
    expect(subscriber).toBeTruthy();

    const res = await removeSubscriberChannel(subscriber!, "email");
    expect(res.deleted).toBe(false);
    expect(res.remaining).toEqual(["telegram"]);

    const updated = await getSubscriber(subscriber!.id);
    expect(updated?.channels.email).toBeUndefined();
    expect(updated?.channels.telegram).toBeDefined();
  });

  it("deletes the subscriber when the last remaining channel is removed", async () => {
    const { subscriber } = await createSubscriber(
      "Sam",
      { email: "sam@example.com" },
      { categories: ["Software"], hotOnly: true },
      { trustEmail: true },
    );
    const res = await removeSubscriberChannel(subscriber!, "email");
    expect(res.deleted).toBe(true);
    expect(res.remaining).toEqual([]);
    expect(await getByManageToken(subscriber!.manageToken)).toBeNull();
  });

  it("deletes everything when channel is 'all'", async () => {
    const { subscriber } = await createSubscriber(
      "Jordan",
      { email: "jordan@example.com", telegram: true },
      { categories: ["Software"], hotOnly: true },
      { trustEmail: true },
    );
    const res = await removeSubscriberChannel(subscriber!, "all");
    expect(res.deleted).toBe(true);
    expect(await getSubscriber(subscriber!.id)).toBeNull();
  });

  it("unlinks WhatsApp alerts by phone number on STOP reply", async () => {
    const { subscriber } = await createSubscriber(
      "Taylor",
      { email: "taylor@example.com", telegram: true },
      { categories: ["Software"], hotOnly: true },
      { trustEmail: true },
    );
    subscriber!.channels.whatsapp = { phone: "+14155550199", verified: true };
    const { saveSubscriber } = await import("../src/lib/subscribers");
    await saveSubscriber(subscriber!);

    const removed = await unlinkWhatsAppPhone("14155550199");
    expect(removed).toBe(1);
    const after = await getSubscriber(subscriber!.id);
    expect(after?.channels.whatsapp).toBeUndefined();
    expect(after?.channels.email).toBeDefined();
  });
});
