import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PATCH as moderate } from "@/app/api/admin/organizations/[id]/route";
import {
  GET as adminDownload,
  PATCH as review,
} from "@/app/api/admin/supplier-documents/[id]/route";
import { GET as adminList } from "@/app/api/admin/supplier-documents/route";
import { POST as login } from "@/app/api/auth/login/route";
import { GET as download } from "@/app/api/organizations/me/supplier-documents/[id]/route";
import {
  GET as list,
  POST as upload,
} from "@/app/api/organizations/me/supplier-documents/route";
import { getDb } from "@/db";
import {
  auditLogs,
  organizationDocuments,
  organizations,
  outboxEvents,
  privateStorageObjects,
} from "@/db/schema";
import { withTenant } from "@/modules/auth-orgs/tenant";
import { sessionCookie } from "@/modules/auth-orgs/session";
import {
  enqueueSupplierDocumentReminders,
  purgeSupplierDocumentFiles,
  resolveSupplierDocumentReminderRecipient,
} from "@/modules/compliance/supplier-document-reminders";
import {
  createDrizzleOutboxStore,
  OutboxDispatcher,
} from "@/modules/notifications";
import {
  addMember,
  createTestDatabase,
  managementUrl,
  origin,
  params,
  promoteToPlatformAdmin,
  registerCompany,
  request,
} from "./support/postgres";

vi.mock("server-only", () => ({}));
const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: cookie.token }) }),
}));

const supplierPath = "/api/organizations/me/supplier-documents";
const adminPath = "/api/admin/supplier-documents";
const pdf = "%PDF-1.7\n";

function uploadRequest(
  validUntil: string,
  replacesDocumentId?: string,
  file = new File([pdf], "registro.pdf"),
) {
  const form = new FormData();
  form.set("type", "CRMV");
  form.set("validUntil", validUntil);
  form.set("file", file);
  if (replacesDocumentId) form.set("replacesDocumentId", replacesDocumentId);
  return new Request(origin + supplierPath, {
    method: "POST",
    headers: { Origin: origin },
    body: form,
  });
}

function relativeDate(days: number, now = new Date()) {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

describe.skipIf(!managementUrl)("supplier compliance documents", () => {
  let cleanup: (() => Promise<void>) | undefined;
  let directory: string | undefined;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "supplyhub-compliance-"));
    vi.stubEnv("STORAGE_DRIVER", "local");
    vi.stubEnv("STORAGE_LOCAL_DIR", directory);
    cleanup = await createTestDatabase("supplyhub_compliance");
  });

  afterAll(async () => {
    await cleanup?.();
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  it("isolates access, retains replacements and attributes only manual reviews", async () => {
    const owner = await registerCompany(8101, "SUPPLIER");
    const other = await registerCompany(8102, "SUPPLIER");
    const admin = await registerCompany(8103, "BUYER");
    const member = await addMember(
      owner.organizationId,
      "SALES_AGENT",
      "sales8101@example.com",
    );
    await promoteToPlatformAdmin(admin.userId);
    const validity = relativeDate(60);

    cookie.token = undefined;
    expect((await list(request("GET", supplierPath))).status).toBe(401);
    cookie.token = member.token;
    expect((await upload(uploadRequest(validity))).status).toBe(403);
    cookie.token = owner.token;
    expect(
      (
        await upload(
          uploadRequest(validity, undefined, new File(["fake"], "invalid.pdf")),
        )
      ).status,
    ).toBe(415);
    expect(
      (
        await upload(
          uploadRequest(
            validity,
            undefined,
            new File([new Uint8Array(10 * 1024 * 1024 + 1)], "large.pdf"),
          ),
        )
      ).status,
    ).toBe(413);
    expect((await upload(uploadRequest(relativeDate(-1)))).status).toBe(422);
    const created = await upload(uploadRequest(validity));
    expect(created.status).toBe(201);
    const { document } = await created.json();
    expect(document).toMatchObject({
      status: "PENDING",
      validUntil: validity,
      verifiedAt: null,
    });
    expect(document).not.toHaveProperty("storageObjectId");
    expect(document).not.toHaveProperty("fileKey");
    const filePath = supplierPath + "/" + document.id;
    const adminFilePath = adminPath + "/" + document.id;
    const context = params(document.id);
    const reviewRequest = () =>
      request("PATCH", adminFilePath, {
        status: "APPROVED",
        reason: "Registro conferido manualmente",
      });
    expect((await review(reviewRequest(), context)).status).toBe(403);

    const readTenantDocuments = (identity: Parameters<typeof withTenant>[0]) =>
      withTenant(identity, "company:read", (tx) =>
        tx.select({ id: organizationDocuments.id }).from(organizationDocuments),
      );
    const readTenantFiles = (identity: Parameters<typeof withTenant>[0]) =>
      withTenant(identity, "company:read", (tx) =>
        tx.select({ id: privateStorageObjects.id }).from(privateStorageObjects),
      );
    await expect(readTenantDocuments(owner)).resolves.toEqual([
      { id: document.id },
    ]);
    await expect(readTenantDocuments(other)).resolves.toEqual([]);
    await expect(
      readTenantDocuments({ ...member, organizationId: owner.organizationId }),
    ).resolves.toEqual([]);
    await expect(readTenantFiles(owner)).resolves.toHaveLength(1);
    await expect(readTenantFiles(other)).resolves.toEqual([]);
    await expect(
      readTenantFiles({ ...member, organizationId: owner.organizationId }),
    ).resolves.toEqual([]);
    await expect(
      withTenant(owner, "company:write", (tx) =>
        tx
          .update(organizationDocuments)
          .set({ status: "APPROVED" })
          .where(eq(organizationDocuments.id, document.id)),
      ),
    ).rejects.toMatchObject({ cause: { code: "42501" } });

    cookie.token = other.token;
    expect((await download(request("GET", filePath), context)).status).toBe(
      404,
    );
    await expect(
      (await list(request("GET", supplierPath))).json(),
    ).resolves.toEqual({ documents: [] });
    expect((await upload(uploadRequest(validity, document.id))).status).toBe(
      409,
    );
    expect(
      (await adminDownload(request("GET", adminFilePath), context)).status,
    ).toBe(403);

    cookie.token = admin.token;
    const file = await adminDownload(request("GET", adminFilePath), context);
    expect(file.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await file.text()).toBe(pdf);
    expect((await upload(uploadRequest(validity))).status).toBe(403);
    expect(
      (
        await review(
          request("PATCH", adminFilePath, { status: "APPROVED", reason: " " }),
          context,
        )
      ).status,
    ).toBe(400);
    const reviewed = await review(reviewRequest(), context);
    expect(reviewed.status).toBe(200);
    expect((await reviewed.json()).document).toMatchObject({
      verifiedByUserId: admin.userId,
      status: "APPROVED",
      reviewReason: "Registro conferido manualmente",
      verifiedAt: expect.any(String),
    });
    expect((await review(reviewRequest(), context)).status).toBe(404);
    const audit = await getDb()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, "supplier_document.reviewed"));
    expect(audit).toMatchObject([
      {
        actorUserId: admin.userId,
        entityId: document.id,
        organizationId: owner.organizationId,
      },
    ]);

    cookie.token = owner.token;
    const replaced = await upload(
      uploadRequest(validity, document.id.toUpperCase()),
    );
    expect(replaced.status).toBe(201);
    expect((await replaced.json()).document).toMatchObject({
      replacesDocumentId: document.id,
      status: "PENDING",
      verifiedAt: null,
    });
    expect((await download(request("GET", filePath), context)).status).toBe(
      200,
    );
    cookie.token = admin.token;
    const history = await adminList(
      request("GET", adminPath + "?organizationId=" + owner.organizationId),
    );
    expect((await history.json()).documents).toMatchObject([
      { status: "PENDING", supersededAt: null },
      { id: document.id, status: "APPROVED", supersededAt: expect.any(String) },
    ]);
    const [pending] = await getDb()
      .select({ id: organizationDocuments.id })
      .from(organizationDocuments)
      .where(eq(organizationDocuments.replacesDocumentId, document.id));
    await getDb()
      .update(organizations)
      .set({ anonymizedAt: new Date(), status: "SUSPENDED" })
      .where(eq(organizations.id, owner.organizationId));
    expect(
      (
        await review(
          request("PATCH", adminPath + "/" + pending.id, {
            status: "APPROVED",
            reason: "Registro conferido manualmente",
          }),
          params(pending.id),
        )
      ).status,
    ).toBe(404);

    expect(
      (
        await moderate(
          request("PATCH", "/api/admin/organizations/" + owner.organizationId, {
            status: "ACTIVE",
          }),
          params(owner.organizationId),
        )
      ).status,
    ).toBe(200);
    const newSession = await login(
      request("POST", "/api/auth/login", {
        email: "empresa8101@example.com",
        password: "uma senha longa e exclusiva de teste",
      }),
    );
    expect(newSession.status).toBe(200);
    cookie.token = newSession.headers
      .get("set-cookie")
      ?.split(";")[0]
      .slice(sessionCookie.length + 1);
    const reactivatedList = await list(request("GET", supplierPath));
    expect(reactivatedList.status).toBe(200);
    await expect(reactivatedList.json()).resolves.toEqual({ documents: [] });
    await expect(readTenantDocuments(owner)).resolves.toEqual([]);
    await expect(readTenantFiles(owner)).resolves.toEqual([]);
  });

  it("sends each expiry threshold once, skips superseded files and never validates a submission", async () => {
    const owner = await registerCompany(8104, "SUPPLIER");
    cookie.token = owner.token;
    const now = new Date();
    const validity = relativeDate(31, now);
    const { document: first } = await (
      await upload(uploadRequest(validity))
    ).json();
    const db = getDb();
    const clock = (days: number) => new Date(now.getTime() + days * 86_400_000);
    const send = vi.fn();
    let workerNow = clock(1);
    const dispatcher = new OutboxDispatcher(createDrizzleOutboxStore(db), {
      clock: () => workerNow,
      email: { send },
      makeInviteLink: vi.fn(),
      resolveSupplierDocumentReminderRecipient: (id) =>
        resolveSupplierDocumentReminderRecipient(db, id, workerNow),
    });
    await enqueueSupplierDocumentReminders(db, now);
    expect(await db.select().from(outboxEvents)).toEqual([]);
    await enqueueSupplierDocumentReminders(db, workerNow);
    await enqueueSupplierDocumentReminders(db, workerNow);
    expect(
      await db.select({ key: outboxEvents.idempotencyKey }).from(outboxEvents),
    ).toEqual([{ key: "30" }]);
    await db
      .update(organizations)
      .set({ email: "novo-email@example.com" })
      .where(eq(organizations.id, owner.organizationId));
    workerNow = clock(24);
    await dispatcher.processPending();
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "novo-email@example.com",
        text: expect.stringContaining("Registro no CRMV"),
      }),
    );

    await enqueueSupplierDocumentReminders(db, workerNow);
    await enqueueSupplierDocumentReminders(db, workerNow);
    await dispatcher.processPending();
    expect(send).toHaveBeenCalledTimes(2);
    const oldJobs = await db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, first.id));
    expect(oldJobs.map((row) => row.idempotencyKey).sort()).toEqual([
      "30",
      "7",
    ]);

    const { document: second } = await (
      await upload(uploadRequest(validity, first.id))
    ).json();
    await enqueueSupplierDocumentReminders(db, workerNow);
    await upload(uploadRequest(validity, second.id));
    await dispatcher.processPending();
    expect(send).toHaveBeenCalledTimes(2);
    const rows = await db
      .select()
      .from(organizationDocuments)
      .where(eq(organizationDocuments.organizationId, owner.organizationId));
    expect(rows).toHaveLength(3);
    expect(
      rows.every((row) => row.status === "PENDING" && row.verifiedAt === null),
    ).toBe(true);
    await purgeSupplierDocumentFiles(db, clock(400));
    const retained = await db
      .select()
      .from(organizationDocuments)
      .where(eq(organizationDocuments.organizationId, owner.organizationId));
    expect(retained).toHaveLength(3);
    expect(retained.every((row) => row.storageObjectId === null)).toBe(true);
    expect(
      (
        await download(
          request("GET", supplierPath + "/" + first.id),
          params(first.id),
        )
      ).status,
    ).toBe(404);
  });
});
