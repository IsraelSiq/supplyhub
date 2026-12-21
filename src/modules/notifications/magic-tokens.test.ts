import { describe, expect, it, vi } from "vitest";
import { inviteId, orgId, rfqId } from "./fixtures.test-support";
import {
  generateMagicToken,
  hashMagicToken,
  MagicTokenService,
  TokenRateLimiter,
  type MagicInvite,
  type MagicTokenTransaction,
} from "./magic-tokens";

const initialTime = new Date("2026-07-01T12:00:00Z");
const anotherId = "d0ffe6b2-7e58-4dc4-83b7-b48d0f95ff1e";
const testSecret = "ab".repeat(32);

function setup() {
  let now = initialTime;
  const invite: MagicInvite = {
    id: inviteId,
    rfqId,
    supplierOrganizationId: orgId,
    status: "PENDING",
    magicTokenHash: null,
    tokenExpiresAt: null,
    revokedAt: null,
    viewedAt: null,
    rfqStatus: "OPEN",
    supplierStatus: "ACTIVE",
    deadlineAt: null,
  };
  const other: MagicInvite = { ...invite, id: anotherId };
  const invites = [invite, other];
  const entries: Parameters<MagicTokenTransaction["audit"]>[0][] = [];
  const tx: MagicTokenTransaction = {
    findInvite: vi.fn(async (lookup) =>
      invites.find((row) =>
        "id" in lookup
          ? row.id === lookup.id
          : row.magicTokenHash === lookup.hash,
      ),
    ),
    saveToken: vi.fn(async (id, hash, expiresAt) => {
      Object.assign(
        invites.find((row) => row.id === id)!,
        { magicTokenHash: hash, tokenExpiresAt: expiresAt },
      );
    }),
    async markViewed(id, viewedAt) {
      Object.assign(
        invites.find((row) => row.id === id)!,
        { status: "VIEWED", viewedAt },
      );
    },
    async revoke(scope, revokedAt) {
      const rows = invites.filter(
        (row) =>
          !row.revokedAt &&
          ("id" in scope ? row.id === scope.id : row.rfqId === scope.rfqId),
      );
      rows.forEach((row) => {
        row.revokedAt = revokedAt;
      });
      return rows;
    },
    async countAttempts(ip, since, knownInvite) {
      return entries.filter(
        (entry) =>
          entry.ip === ip &&
          entry.createdAt! > since &&
          (knownInvite
            ? entry.action === "magic_token.verified" &&
              entry.entityId === knownInvite
            : entry.action === "magic_token.rejected"),
      ).length;
    },
    async audit(entry) {
      entries.push(entry);
    },
  };
  const service = new MagicTokenService(
    { transaction: (operation) => operation(tx) },
    new TokenRateLimiter(2, 60_000),
    () => now,
  );
  const advance = (ms: number) => {
    now = new Date(now.getTime() + ms);
  };
  return { advance, service, invite, entries, tx };
}

describe("MagicTokenService", () => {
  it("issues unpredictable 256-bit tokens, stores SHA-256 only, and returns scoped invite info", async () => {
    const { service, tx, entries, invite } = setup();
    const { token, expiresAt } = await service.issueToken(inviteId);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(generateMagicToken()).not.toBe(token);
    expect(hashMagicToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(tx.saveToken).toHaveBeenCalledExactlyOnceWith(
      inviteId,
      hashMagicToken(token),
      expiresAt,
      initialTime,
    );
    await expect(service.verifyToken(token, "127.0.0.1")).resolves.toEqual({
      ok: true,
      invite: { id: inviteId, rfqId, supplierOrganizationId: orgId },
    });
    expect(invite.status).toBe("VIEWED");
    expect(invite.viewedAt).toEqual(initialTime);
    expect(entries.map(({ action }) => action)).toEqual([
      "magic_token.issued",
      "magic_token.verified",
    ]);
    expect(JSON.stringify(entries)).not.toContain(token);
    expect(JSON.stringify(entries)).not.toContain(hashMagicToken(token));
  });

  it("expires at the earlier of token TTL and RFQ deadline", async () => {
    const { service, advance, invite, entries } = setup();
    const first = await service.issueToken(inviteId, { ttlMs: 500 });
    advance(500);
    await expect(service.verifyToken(first.token)).resolves.toEqual({
      ok: false,
      reason: "expired",
    });
    invite.deadlineAt = new Date(initialTime.getTime() + 1_000);
    const second = await service.issueToken(inviteId, { ttlMs: 5_000 });
    expect(second.expiresAt).toEqual(invite.deadlineAt);
    advance(500);
    await expect(service.verifyToken(second.token)).resolves.toEqual({
      ok: false,
      reason: "expired",
    });
    expect(entries.at(-1)?.metadata).toEqual({ reason: "expired" });
  });

  it("revokes individual and RFQ-wide tokens idempotently and prevents automatic reissuance", async () => {
    const { service, entries } = setup();
    const first = await service.issueDeliveryToken(inviteId, testSecret);
    const second = await service.issueDeliveryToken(anotherId, testSecret);
    expect(first.token).not.toBe(second.token);
    await expect(
      service.issueDeliveryToken(inviteId, testSecret),
    ).resolves.toEqual(first);
    await expect(service.revokeInviteToken(inviteId)).resolves.toBe(true);
    await expect(service.revokeRfqTokens(rfqId)).resolves.toBe(1);
    await expect(service.revokeRfqTokens(rfqId)).resolves.toBe(0);
    await expect(service.verifyToken(first.token)).resolves.toEqual({
      ok: false,
      reason: "revoked",
    });
    await expect(service.verifyToken(second.token)).resolves.toEqual({
      ok: false,
      reason: "revoked",
    });
    await expect(
      service.issueDeliveryToken(inviteId, testSecret),
    ).rejects.toThrow("Convite indisponível");
    expect(
      entries
        .filter((entry) => entry.action === "magic_token.revoked")
        .map((entry) => entry.entityId),
    ).toEqual([inviteId, anotherId]);
  });

  it("does not overwrite a separately issued token or renew a delivery token after expiry", async () => {
    const { service, advance } = setup();
    await service.issueToken(inviteId);
    await expect(
      service.issueDeliveryToken(inviteId, testSecret),
    ).rejects.toThrow("token diferente");
    const pending = await service.issueDeliveryToken(anotherId, testSecret);
    advance(pending.expiresAt.getTime() - initialTime.getTime());
    await expect(
      service.issueDeliveryToken(anotherId, testSecret),
    ).rejects.toThrow("expirado");
  });

  it("rejects inactive invitations and closed RFQs even without explicit revocation", async () => {
    const { service, invite } = setup();
    const { token } = await service.issueToken(inviteId);
    invite.status = "RESPONDED";
    await expect(service.verifyToken(token)).resolves.toEqual({
      ok: false,
      reason: "inactive",
    });
    invite.rfqStatus = "CLOSED";
    await expect(service.verifyToken(token)).resolves.toEqual({
      ok: false,
      reason: "revoked",
    });
  });

  it("rejects malformed and unknown tokens, rate-limits each IP, and unblocks after the window", async () => {
    const { service, tx, entries, advance } = setup();
    const ip = "192.0.2.1";
    const invalid = { ok: false, reason: "invalid" };
    await expect(service.verifyToken("", ip)).resolves.toEqual(invalid);
    expect(tx.findInvite).not.toHaveBeenCalled();
    await expect(
      service.verifyToken(generateMagicToken(), ip),
    ).resolves.toEqual(invalid);
    const entriesBeforeLimit = [...entries];
    await expect(
      service.verifyToken(generateMagicToken(), ip),
    ).resolves.toEqual({ ok: false, reason: "rate_limited" });
    expect(tx.findInvite).toHaveBeenCalledTimes(2);
    expect(entries).toEqual(entriesBeforeLimit);
    const { token } = await service.issueToken(inviteId);
    await expect(service.verifyToken(token, ip)).resolves.toMatchObject({
      ok: true,
    });
    await expect(service.verifyToken("wrong", "192.0.2.2")).resolves.toEqual(
      invalid,
    );
    advance(60_000);
    await expect(service.verifyToken("wrong", ip)).resolves.toEqual(invalid);
  });

  it("limits anonymous rejections without blocking active invites or auditing 429s", async () => {
    const { service, entries, invite } = setup();
    const { token } = await service.issueToken(inviteId);
    const invalid = { ok: false, reason: "invalid" };
    await expect(service.verifyToken(token)).resolves.toMatchObject({
      ok: true,
    });
    await expect(service.verifyToken("wrong")).resolves.toEqual(invalid);
    await expect(service.verifyToken("wrong")).resolves.toEqual(invalid);
    const beforeLimit = [...entries];
    await expect(service.verifyToken("wrong")).resolves.toEqual({
      ok: false,
      reason: "rate_limited",
    });
    expect(entries).toEqual(beforeLimit);
    await expect(service.verifyToken(token)).resolves.toMatchObject({
      ok: true,
    });
    expect(entries.at(-1)?.action).toBe("magic_token.verified");
    invite.revokedAt = initialTime;
    await expect(service.verifyToken(token)).resolves.toEqual({
      ok: false,
      reason: "rate_limited",
    });
    expect(entries).toHaveLength(beforeLimit.length + 1);
  });

  it("keeps active invitations on independent quotas for the same IP", async () => {
    const { service } = setup();
    const { token: first } = await service.issueToken(inviteId);
    const { token: second } = await service.issueToken(anotherId);
    const ip = "192.0.2.1";
    await expect(service.verifyToken(first, ip)).resolves.toMatchObject({
      ok: true,
    });
    await expect(service.verifyToken(first, ip)).resolves.toMatchObject({
      ok: true,
    });
    await expect(service.verifyToken(first, ip)).resolves.toEqual({
      ok: false,
      reason: "rate_limited",
    });
    await expect(service.verifyToken(second, ip)).resolves.toMatchObject({
      ok: true,
    });
  });
});
