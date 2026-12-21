import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as processPending } from "@/app/api/notifications/process/route";
import { POST as verify } from "@/app/api/notifications/magic-links/verify/route";
import { POST as whatsappLink } from "@/app/api/notifications/whatsapp-link/route";
import {
  enqueueSupplierDocumentReminders,
  purgeSupplierDocumentFiles,
} from "@/modules/compliance/supplier-document-reminders";
import { purgeExpiredPriceSnapshots } from "@/modules/price-history/service";
import { eventExamples, inviteId, orgId, rfqId } from "./fixtures.test-support";
import { MagicTokenService } from "./magic-tokens";
import { OutboxDispatcher } from "./outbox";

vi.mock("@/db", () => ({ getDb: () => ({}) }));
vi.mock("@/modules/compliance/supplier-document-reminders", () => ({
  enqueueSupplierDocumentReminders: vi.fn(),
  purgeSupplierDocumentFiles: vi.fn(),
}));
vi.mock("@/modules/price-history/service", () => ({
  purgeExpiredPriceSnapshots: vi.fn(),
}));
vi.mock("@/modules/platform/rate-limit-store", () => ({
  consumeBucket: async () => ({ attempts: 1, resetsAt: Date.now() + 60_000 }),
  findRateLimitedInvite: async () => undefined,
}));

function post(body?: unknown, headers?: HeadersInit) {
  return new Request("http://localhost", {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("notification routes", () => {
  it("protects the dispatcher and marks responses as not cacheable", async () => {
    vi.stubEnv("DATABASE_URL", "");
    expect((await processPending(post())).status).toBe(503);
    vi.stubEnv("DATABASE_URL", "test");
    const secret = "s".repeat(32);
    vi.stubEnv("NOTIFICATIONS_PROCESS_SECRET", secret);
    const dispatch = vi
      .spyOn(OutboxDispatcher.prototype, "processPending")
      .mockResolvedValue([]);
    expect((await processPending(post())).status).toBe(401);
    expect(dispatch).not.toHaveBeenCalled();
    expect(enqueueSupplierDocumentReminders).not.toHaveBeenCalled();
    const response = await processPending(
      post(undefined, { authorization: `Bearer ${secret}` }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(enqueueSupplierDocumentReminders).toHaveBeenCalledOnce();
    expect(purgeSupplierDocumentFiles).toHaveBeenCalledOnce();
    expect(purgeExpiredPriceSnapshots).toHaveBeenCalledOnce();
    await expect(response.json()).resolves.toEqual({ results: [] });
  });

  it("handles verification errors and exposes only scoped invite identifiers", async () => {
    vi.stubEnv("DATABASE_URL", "");
    expect((await verify(post({ token: "sample" }))).status).toBe(503);
    vi.stubEnv("DATABASE_URL", "test");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("TRUST_PROXY", "1");
    const verification = vi
      .spyOn(MagicTokenService.prototype, "verifyToken")
      .mockResolvedValueOnce({ ok: false, reason: "invalid" })
      .mockResolvedValueOnce({ ok: false, reason: "expired" })
      .mockResolvedValueOnce({ ok: false, reason: "revoked" })
      .mockResolvedValueOnce({ ok: false, reason: "rate_limited" })
      .mockResolvedValueOnce({
        ok: true,
        invite: { id: inviteId, rfqId, supplierOrganizationId: orgId },
      });
    expect((await verify(post({}))).status).toBe(400);
    expect(verification).not.toHaveBeenCalled();
    for (const status of [401, 410, 410, 429]) {
      expect((await verify(post({ token: "sample" }))).status).toBe(status);
    }
    const response = await verify(
      post(
        { token: "sample" },
        {
          "x-vercel-forwarded-for": "192.0.2.5",
          "x-forwarded-for": "192.0.2.100",
        },
      ),
    );
    expect(verification).toHaveBeenLastCalledWith("sample", "192.0.2.5");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      id: inviteId,
      rfqId,
      supplierOrganizationId: orgId,
    });
  });

  it.each([
    [
      { "x-forwarded-for": "192.0.2.5, 192.0.2.6", "x-real-ip": "192.0.2.7" },
      "192.0.2.5",
    ],
    [{ "x-real-ip": "192.0.2.7" }, "192.0.2.7"],
    [{}, undefined],
  ] as const)(
    "extracts the non-Vercel client IP from trusted proxy headers %j",
    async (headers, ip) => {
      vi.stubEnv("DATABASE_URL", "test");
      vi.stubEnv("VERCEL", undefined);
      vi.stubEnv("TRUST_PROXY", "1");
      const verification = vi
        .spyOn(MagicTokenService.prototype, "verifyToken")
        .mockResolvedValue({ ok: false, reason: "invalid" });
      expect(
        (await verify(post({ token: "sample" }, { ...headers }))).status,
      ).toBe(401);
      expect(verification).toHaveBeenCalledExactlyOnceWith("sample", ip);
    },
  );

  it("ignores client-supplied forwarding headers outside Vercel without proxy trust", async () => {
    vi.stubEnv("DATABASE_URL", "test");
    vi.stubEnv("VERCEL", undefined);
    vi.stubEnv("TRUST_PROXY", undefined);
    const verification = vi
      .spyOn(MagicTokenService.prototype, "verifyToken")
      .mockResolvedValue({ ok: false, reason: "invalid" });
    const response = await verify(
      post(
        { token: "sample" },
        {
          "x-forwarded-for": "192.0.2.5",
          "x-real-ip": "192.0.2.7",
          "x-vercel-forwarded-for": "192.0.2.8",
        },
      ),
    );
    expect(response.status).toBe(401);
    expect(verification).toHaveBeenCalledExactlyOnceWith("sample", undefined);
  });

  it("renders WhatsApp without a phone and rejects invalid payload, phone, and URL schemes", async () => {
    const event = eventExamples[0];
    const response = await whatsappLink(post({ event }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const { url, message } = await response.json();
    expect(new URL(url).origin).toBe("https://wa.me");
    expect(new URL(url).searchParams.get("text")).toBe(message);
    expect((await whatsappLink(post())).status).toBe(400);
    expect((await whatsappLink(post({ event, phone: "123" }))).status).toBe(
      400,
    );
    expect(
      (
        await whatsappLink(
          post({
            event: {
              ...event,
              payload: { ...event.payload, link: "javascript:alert(1)" },
            },
          }),
        )
      ).status,
    ).toBe(400);
  });
});
