import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  eventExamples,
  inviteEmail,
  inviteId,
  rfqId,
} from "./fixtures.test-support";
import {
  OutboxDispatcher,
  OutboxService,
  type OutboxRow,
  type OutboxStore,
} from "./outbox";
import { InMemoryEmailSink } from "./resend-adapter";

function setup() {
  let now = new Date("2026-07-01T12:00:00Z");
  const rows: OutboxRow[] = [];
  const store: OutboxStore = {
    async enqueue(event, key) {
      const found =
        key &&
        rows.find(
          (row) =>
            row.type === event.type &&
            row.aggregateId === event.aggregateId &&
            row.channel === event.channel &&
            row.payload.idempotencyKey === key,
        );
      if (found) return found;
      const row: OutboxRow = {
        id: randomUUID(),
        status: "PENDING",
        attempts: 0,
        maxAttempts: 5,
        idempotencyKey: key ?? event.idempotencyKey ?? null,
        correlationId: event.correlationId ?? "test-correlation-id",
        createdAt: now,
        processedAt: null,
        deadLetteredAt: null,
        requeuedAt: null,
        lockedAt: null,
        lockedBy: null,
        lastAttemptAt: null,
        lastDurationMs: null,
        lastError: null,
        channel: null,
        ...event,
        availableAt: event.availableAt ?? now,
      };
      rows.push(row);
      return row;
    },
    async claimDue(clock, lease, limit) {
      const due = rows
        .filter(
          (row) =>
            ["PENDING", "PROCESSING"].includes(row.status) &&
            row.availableAt <= clock,
        )
        .slice(0, limit);
      return due.map((row) => ({
        ...Object.assign(row, {
          status: "PROCESSING",
          attempts: row.attempts + 1,
          availableAt: lease,
        }),
      }));
    },
    async settle(id, attempt, result) {
      const row = rows.find(
        (row) =>
          row.id === id &&
          row.attempts === attempt &&
          row.status === "PROCESSING",
      );
      if (row) Object.assign(row, result);
      return !!row;
    },
  };
  const sink = new InMemoryEmailSink();
  const clock = () => now;
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  const email = { send: vi.fn(sink.send.bind(sink)) };
  const makeInviteLink = vi.fn(async () => eventExamples[0].payload.link);
  const dispatcher = new OutboxDispatcher(store, {
    email,
    makeInviteLink,
    clock,
    maxAttempts: 3,
    baseDelayMs: 100,
  });
  return {
    store,
    service: new OutboxService(store),
    dispatcher,
    rows,
    sink,
    email,
    makeInviteLink,
    clock,
    advance,
  };
}

describe("OutboxService", () => {
  it("deduplicates by explicit key, type, aggregate and channel, without persisting an invitation link", async () => {
    const { service, rows } = setup();
    const input = { ...inviteEmail, idempotencyKey: "invite-42" };
    const first = await service.enqueue(input);
    await expect(service.enqueue(input)).resolves.toEqual(first);
    await service.enqueue({ ...input, channel: "WHATSAPP_LINK" });
    await service.enqueue({ ...input, aggregateId: inviteId });
    await service.enqueue({ ...input, ...eventExamples[1] });
    await service.enqueue({ ...input, idempotencyKey: undefined });
    expect(rows).toHaveLength(5);
    expect(first.payload).toMatchObject({
      idempotencyKey: "invite-42",
      event: { inviteId },
    });
    expect(() =>
      service.enqueue({
        ...input,
        payload: { ...input.payload, link: eventExamples[0].payload.link },
      } as typeof input),
    ).toThrow();
    expect(JSON.stringify(rows)).not.toContain(eventExamples[0].payload.link);
  });

  it("rejects email without a recipient and WhatsApp with a bad phone", () => {
    const { service } = setup();
    expect(() =>
      service.enqueue({ ...inviteEmail, recipientEmail: undefined }),
    ).toThrow();
    expect(() =>
      service.enqueue({
        ...inviteEmail,
        channel: "WHATSAPP_LINK",
        phone: "123",
      }),
    ).toThrow();
  });
});

describe("OutboxDispatcher", () => {
  it("dispatches all three email events, generates a manual WhatsApp link, and completes in-app", async () => {
    const { service, dispatcher, rows, sink, makeInviteLink, clock } = setup();
    const invite = await service.enqueue(inviteEmail);
    for (const event of [eventExamples[1], eventExamples[2]]) {
      await service.enqueue({ ...inviteEmail, ...event, aggregateId: rfqId });
    }
    const whatsapp = await service.enqueue({
      ...inviteEmail,
      channel: "WHATSAPP_LINK",
      phone: "51999990001",
    });
    await service.enqueue({ ...inviteEmail, channel: "IN_APP" });
    const results = await dispatcher.processPending();
    expect(results.map(({ status }) => status)).toEqual(Array(5).fill("SENT"));
    expect(sink.messages.map(({ subject }) => subject).sort()).toEqual([
      "Convite para cotação no SupplyHub",
      "Nova proposta recebida no SupplyHub",
      "Pedido fechado no SupplyHub",
    ]);
    expect(
      sink.messages.find(
        ({ subject }) => subject === "Convite para cotação no SupplyHub",
      )?.idempotencyKey,
    ).toBe(`supplyhub-outbox/${invite.id}`);
    expect(makeInviteLink).toHaveBeenCalledTimes(2);
    expect(makeInviteLink).toHaveBeenCalledWith(inviteId);
    expect(rows.map(({ processedAt }) => processedAt)).toEqual(
      Array(5).fill(clock()),
    );
    const url = new URL(
      results.find(({ id }) => id === whatsapp.id)!.whatsAppUrl!,
    );
    expect(url.pathname).toBe("/5551999990001");
    expect(url.searchParams.get("text")).toContain(
      eventExamples[0].payload.link,
    );
    expect(JSON.stringify(rows)).not.toContain(eventExamples[0].payload.link);
    await expect(dispatcher.processPending()).resolves.toEqual([]);
  });

  it("skips future and live leases and recovers abandoned processing", async () => {
    const { service, dispatcher, store, clock, advance, rows } = setup();
    await expect(dispatcher.processPending()).resolves.toEqual([]);
    await service.enqueue({
      ...inviteEmail,
      availableAt: new Date(clock().getTime() + 1000),
    });
    await expect(dispatcher.processPending()).resolves.toEqual([]);
    advance(1000);
    await store.claimDue(clock(), new Date(clock().getTime() + 100), 1);
    await expect(dispatcher.processPending()).resolves.toEqual([]);
    advance(100);
    await expect(dispatcher.processPending()).resolves.toMatchObject([
      { status: "SENT" },
    ]);
    expect(rows[0].attempts).toBe(2);
  });

  it("backs off exponentially with stable provider idempotency and fails after the maximum", async () => {
    const { service, dispatcher, email, rows, advance, clock } = setup();
    email.send.mockRejectedValue(new Error("sensitive provider details"));
    await service.enqueue(inviteEmail);
    await expect(dispatcher.processPending()).resolves.toMatchObject([
      { status: "PENDING" },
    ]);
    expect(rows[0].availableAt.getTime()).toBe(clock().getTime() + 100);
    await expect(dispatcher.processPending()).resolves.toEqual([]);
    advance(100);
    await expect(dispatcher.processPending()).resolves.toMatchObject([
      { status: "PENDING" },
    ]);
    expect(rows[0].availableAt.getTime()).toBe(clock().getTime() + 200);
    advance(200);
    await expect(dispatcher.processPending()).resolves.toMatchObject([
      { status: "FAILED" },
    ]);
    expect(rows[0]).toMatchObject({
      attempts: 3,
      lastError: "Não foi possível processar a notificação.",
    });
    expect(
      new Set(email.send.mock.calls.map(([message]) => message.idempotencyKey))
        .size,
    ).toBe(1);
    await expect(dispatcher.processPending()).resolves.toEqual([]);
  });

  it("does not send email if invite link preparation completes after job timeout", async () => {
    const { service, store, email } = setup();
    let resolveLink!: (value: string) => void;
    const makeInviteLink = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveLink = resolve;
        }),
    );
    const dispatcher = new OutboxDispatcher(store, {
      email,
      makeInviteLink,
      maxAttempts: 1,
      baseDelayMs: 100,
      maxDelayMs: 400,
      leaseMs: 1000,
      jobTimeoutMs: 25,
    });

    await service.enqueue(inviteEmail);
    const results = await dispatcher.processPending();
    expect(results).toMatchObject([{ status: "FAILED" }]);

    resolveLink(eventExamples[0].payload.link);
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(email.send).not.toHaveBeenCalled();
  });
});
