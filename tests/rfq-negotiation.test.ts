import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as upload } from "@/app/api/rfqs/[id]/negotiation/[inviteId]/attachments/route";
import {
  GET as download,
  POST as issueLink,
} from "@/app/api/rfqs/[id]/negotiation/[inviteId]/attachments/[attachmentId]/route";
import {
  GET as history,
  POST as write,
} from "@/app/api/rfqs/[id]/negotiation/[inviteId]/route";
import { getDb } from "@/db";
import {
  auditLogs,
  outboxEvents,
  privateStorageObjects,
  quotes,
  rfqInvites,
  rfqNegotiationAttachments,
  rfqNegotiationEvents,
  rfqs,
} from "@/db/schema";
import { withTenant } from "@/modules/auth-orgs/tenant";
import {
  attachmentLink,
  validAttachmentLink,
} from "@/modules/rfq/negotiation-download-link";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  origin,
  registerCompany,
  request,
} from "./support/postgres";

vi.mock("server-only", () => ({}));
const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.token }) }),
}));

it("binds temporary download URLs to the exact session and resource", () => {
  const now = 42_000;
  const path = "/api/attachment";
  const params = new URL(attachmentLink("session", path, now), origin)
    .searchParams;
  expect(validAttachmentLink("session", path, params, now + 299_999)).toBe(
    true,
  );
  expect(validAttachmentLink("session", path, params, now + 300_000)).toBe(
    false,
  );
  expect(validAttachmentLink("other", path, params, now)).toBe(false);
  expect(validAttachmentLink("session", path + "2", params, now)).toBe(false);
});

describe.skipIf(!managementUrl)("negociação privada de RFQ", () => {
  type Company = Awaited<ReturnType<typeof registerCompany>>;
  let cleanup: (() => Promise<void>) | undefined;
  let directory: string | undefined;
  let buyer: Company;
  let first: Company;
  let rival: Company;
  let outsider: Company;
  let viewer: Company;
  let wrongSide: Company;
  let id: string;
  let inviteId: string;
  let rivalInvite: string;
  let quoteId: string;
  let endpoint: string;

  function context(attachmentId?: string, invitation = inviteId) {
    return {
      params: Promise.resolve({
        id,
        inviteId: invitation,
        attachmentId: attachmentId ?? "",
      }),
    };
  }

  beforeAll(async () => {
    cleanup = await createTestDatabase("supplyhub_negotiation");
    await mkdir(join(process.cwd(), ".private-storage"), { recursive: true });
    directory = await mkdtemp(
      join(process.cwd(), ".private-storage", "rfq-test-"),
    );
    vi.stubEnv("STORAGE_DRIVER", "local");
    vi.stubEnv("STORAGE_LOCAL_DIR", directory);
    vi.stubEnv("RFQ_ATTACHMENT_CLAMAV", "0");
    [buyer, first, rival, outsider] = await Promise.all([
      registerCompany(71001, "BUYER"),
      registerCompany(71002, "HYBRID"),
      registerCompany(71003, "SUPPLIER"),
      registerCompany(71004, "BUYER"),
    ]);
    viewer = {
      ...first,
      ...(await addMember(
        first.organizationId,
        "VIEWER",
        "viewer-negotiation@example.com",
      )),
    };
    wrongSide = {
      ...first,
      ...(await addMember(
        first.organizationId,
        "BUYER_AGENT",
        "wrong-negotiation@example.com",
      )),
    };
    const [rfq] = await getDb()
      .insert(rfqs)
      .values({
        buyerOrganizationId: buyer.organizationId,
        status: "OPEN",
        deliveryCep: "01001000",
      })
      .returning({ id: rfqs.id });
    id = rfq.id;
    const [a, b] = await getDb()
      .insert(rfqInvites)
      .values([
        {
          rfqId: id,
          supplierOrganizationId: first.organizationId,
          status: "RESPONDED",
        },
        { rfqId: id, supplierOrganizationId: rival.organizationId },
      ])
      .returning({ id: rfqInvites.id });
    inviteId = a.id;
    rivalInvite = b.id;
    endpoint = `/api/rfqs/${id}/negotiation/${inviteId}`;
    const [quote] = await getDb()
      .insert(quotes)
      .values({
        rfqId: id,
        inviteId,
        supplierOrganizationId: first.organizationId,
        status: "SUBMITTED",
        notes: "Original",
      })
      .returning({ id: quotes.id });
    quoteId = quote.id;
  }, 30_000);

  afterAll(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    await cleanup?.();
  });

  it("versions proposals immutably, preserves the original, and confines notifications and history", async () => {
    const proposal = {
      kind: "PROPOSAL",
      terms: { totalCents: 1500, deliveryDays: 2, conditions: "Frete incluso" },
    };
    cookie.token = first.token;
    const initial = await write(request("POST", endpoint, proposal), context());
    expect(initial.status).toBe(201);
    const v1 = await initial.json();
    const revised = await write(
      request("POST", endpoint, {
        ...proposal,
        terms: { ...proposal.terms, totalCents: 1400 },
      }),
      context(),
    );
    expect(revised.status).toBe(201);
    const v2 = await revised.json();
    const decision = { kind: "ACCEPTED", proposalId: v2.id };
    expect(
      (await write(request("POST", endpoint, decision), context())).status,
    ).toBe(403);
    cookie.token = buyer.token;
    expect(
      (await write(request("POST", endpoint, decision), context())).status,
    ).toBe(201);
    expect(
      (await write(request("POST", endpoint, decision), context())).status,
    ).toBe(409);
    const past = new Date(Date.now() - 10_000);
    const [expired] = await getDb()
      .insert(rfqNegotiationEvents)
      .values({
        inviteId,
        actorOrganizationId: first.organizationId,
        actorUserId: first.userId,
        kind: "PROPOSAL",
        terms: proposal.terms,
        version: 3,
        createdAt: past,
        validUntil: new Date(past.getTime() + 5000),
      })
      .returning({ id: rfqNegotiationEvents.id });
    expect(
      (
        await write(
          request("POST", endpoint, { ...decision, proposalId: expired.id }),
          context(),
        )
      ).status,
    ).toBe(409);
    const { events } = await (
      await history(request("GET", endpoint), context())
    ).json();
    expect(events.find(({ id }: { id: string }) => id === v1.id)).toMatchObject(
      { version: 1, status: "PENDING", terms: proposal.terms },
    );
    expect(events.find(({ id }: { id: string }) => id === v2.id)).toMatchObject(
      { version: 2, status: "ACCEPTED", terms: { totalCents: 1400 } },
    );
    expect(
      events.find(({ id }: { id: string }) => id === expired.id),
    ).toMatchObject({ status: "EXPIRED" });
    const firstProposal = events.find(({ id }: { id: string }) => id === v1.id);
    expect(
      Date.parse(firstProposal.validUntil) -
        Date.parse(firstProposal.createdAt),
    ).toBe(72 * 3600_000);
    await expect(
      getDb()
        .update(rfqNegotiationEvents)
        .set({ version: 8 })
        .where(eq(rfqNegotiationEvents.id, v1.id)),
    ).rejects.toThrow();
    const [original] = await getDb()
      .select()
      .from(quotes)
      .where(eq(quotes.id, quoteId));
    expect(original).toMatchObject({ status: "SUBMITTED", notes: "Original" });
    const notifications = await getDb()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, "RFQ_NEGOTIATION_UPDATED"));
    expect(
      notifications.map(({ payload }) => payload.recipientEmail).sort(),
    ).toEqual([
      "empresa71001@example.com",
      "empresa71001@example.com",
      "empresa71002@example.com",
    ]);
    expect(JSON.stringify(notifications)).not.toContain(
      proposal.terms.conditions,
    );
    for (const [company, status] of [
      [rival, 404],
      [outsider, 404],
      [viewer, 403],
      [wrongSide, 403],
    ] as const) {
      cookie.token = company.token;
      expect((await history(request("GET", endpoint), context())).status).toBe(
        status,
      );
      expect(
        (
          await write(
            request("POST", endpoint, { kind: "MESSAGE", message: "Oculta" }),
            context(),
          )
        ).status,
      ).toBe(status);
      expect(
        await withTenant(company, "company:read", (tx) =>
          tx
            .select()
            .from(rfqNegotiationEvents)
            .where(eq(rfqNegotiationEvents.inviteId, inviteId)),
        ),
      ).toEqual([]);
    }
    cookie.token = rival.token;
    const own = await history(
      request("GET", endpoint.replace(inviteId, rivalInvite)),
      context(undefined, rivalInvite),
    );
    expect(await own.json()).toMatchObject({ events: [] });
  });

  it("quarantines unchecked content, enforces attachment scopes, and downloads only via a temporary session link", async () => {
    const path = `${endpoint}/attachments`;
    const fileBody = "%PDF-1.7\n";
    const postFile = (
      body: string | ReadableStream<Uint8Array>,
      eventId?: string,
    ) =>
      upload(
        new Request(origin + path + (eventId ? `?eventId=${eventId}` : ""), {
          method: "POST",
          body,
          headers: { Origin: origin, "x-attachment-name": "contrato.pdf" },
          ...(typeof body !== "string" ? { duplex: "half" } : {}),
        }),
        context(),
      );
    cookie.token = first.token;
    const message = await write(
      request("POST", endpoint, {
        kind: "MESSAGE",
        message: "Segue documentação.",
      }),
      context(),
    );
    const eventId = (await message.json()).id;
    expect((await postFile("não é PDF", eventId)).status).toBe(415);
    expect((await postFile(fileBody, randomUUID())).status).toBe(404);
    expect(
      (
        await postFile(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(10 * 1024 * 1024 + 1));
              controller.close();
            },
          }),
        )
      ).status,
    ).toBe(413);
    const uploaded = await postFile(fileBody, eventId);
    expect(uploaded.status).toBe(201);
    const attachment = await uploaded.json();
    expect(attachment).toMatchObject({
      mime: "application/pdf",
      scanStatus: "PENDING",
    });
    const linkPath = `${path}/${attachment.id}`;
    cookie.token = buyer.token;
    expect(
      (await issueLink(request("POST", linkPath), context(attachment.id)))
        .status,
    ).toBe(404);
    const rows = (company: Company) =>
      withTenant(company, "company:read", async (tx) => ({
        attachments: await tx
          .select()
          .from(rfqNegotiationAttachments)
          .where(eq(rfqNegotiationAttachments.objectId, attachment.id)),
        metadata: await tx
          .select({ id: privateStorageObjects.id })
          .from(privateStorageObjects)
          .where(eq(privateStorageObjects.id, attachment.id)),
      }));
    for (const company of [buyer, first]) {
      expect(await rows(company)).toEqual({
        attachments: [{ objectId: attachment.id, inviteId, eventId }],
        metadata: [{ id: attachment.id }],
      });
    }
    for (const company of [rival, outsider, viewer, wrongSide]) {
      expect(await rows(company)).toEqual({ attachments: [], metadata: [] });
      cookie.token = company.token;
      expect(
        (await issueLink(request("POST", linkPath), context(attachment.id)))
          .status,
      ).toBe(company.organizationId === first.organizationId ? 403 : 404);
    }
    await getDb()
      .update(privateStorageObjects)
      .set({ scanStatus: "CLEAN" })
      .where(eq(privateStorageObjects.id, attachment.id));
    cookie.token = buyer.token;
    const linked = await issueLink(
      request("POST", linkPath),
      context(attachment.id),
    );
    expect(linked.status).toBe(200);
    const { url } = await linked.json();
    expect(
      (await download(request("GET", linkPath), context(attachment.id))).status,
    ).toBe(404);
    cookie.token = first.token;
    expect(
      (await download(request("GET", url), context(attachment.id))).status,
    ).toBe(404);
    cookie.token = buyer.token;
    const downloaded = await download(
      request("GET", url),
      context(attachment.id),
    );
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get("Cache-Control")).toMatch(/no-store/);
    expect(downloaded.headers.get("Content-Disposition")).toMatch(
      /^attachment/,
    );
    expect(await downloaded.text()).toBe(fileBody);
    await getDb()
      .update(privateStorageObjects)
      .set({ retainUntil: new Date(0) })
      .where(eq(privateStorageObjects.id, attachment.id));
    expect(
      (await download(request("GET", url), context(attachment.id))).status,
    ).toBe(404);
    const audits = await getDb()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.entityId, attachment.id));
    expect(audits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: "rfq.attachment.download",
          outcome: "DENIED",
          actorUserId: first.userId,
        }),
        expect.objectContaining({
          action: "rfq.attachment.download",
          outcome: "SUCCESS",
          actorUserId: buyer.userId,
        }),
      ]),
    );
  });

  it("enforces per-session rate limits and preserves history on close despite magic-link revocation", async () => {
    const agent = await addMember(
      first.organizationId,
      "SALES_AGENT",
      "sales-negotiation@example.com",
    );
    cookie.token = agent.token;
    await getDb().update(rfqs).set({ status: "CLOSED" }).where(eq(rfqs.id, id));
    await getDb()
      .update(rfqInvites)
      .set({ revokedAt: new Date() })
      .where(eq(rfqInvites.id, inviteId));
    const response = await history(request("GET", endpoint), context());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      canWrite: false,
      events: expect.arrayContaining([
        expect.objectContaining({ kind: "PROPOSAL" }),
      ]),
    });
    for (let i = 0; i < 15; i++) {
      expect(
        (
          await write(
            request("POST", endpoint, { kind: "MESSAGE", message: "Fechada" }),
            context(),
          )
        ).status,
      ).toBe(409);
    }
    const limited = await write(
      request("POST", endpoint, { kind: "MESSAGE", message: "Fechada" }),
      context(),
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("Retry-After")).toBeTruthy();
    cookie.token = buyer.token;
    expect(
      (
        await write(
          request("POST", endpoint, { kind: "MESSAGE", message: "Fechada" }),
          context(),
        )
      ).status,
    ).toBe(409);
  });
});
