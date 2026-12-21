import { NextResponse } from "next/server";
import { describe, expect, it } from "vitest";
import {
  AUDIT_SCHEMA_VERSION,
  buildAuditRecord,
  computeRetainUntil,
  CORRELATION_ID_HEADER,
  DEFAULT_AUDIT_RETENTION_DAYS,
  getAuditRetentionDays,
  normalizeCorrelationId,
  resolveCorrelationId,
  sanitizeAuditMetadata,
  withCorrelationHeader,
} from "./index";

describe("audit correlation", () => {
  it("normaliza headers válidos e gera UUID quando ausente ou inválido", () => {
    expect(normalizeCorrelationId("req-abc_123.45:67")).toBe(
      "req-abc_123.45:67",
    );
    expect(normalizeCorrelationId("short")).toBeNull();
    expect(normalizeCorrelationId("invalid space here!")).toBeNull();

    const fromCorrelation = resolveCorrelationId(
      new Request("http://localhost/test", {
        headers: { [CORRELATION_ID_HEADER]: "corr-12345678" },
      }),
    );
    expect(fromCorrelation).toBe("corr-12345678");

    const fromRequestId = resolveCorrelationId(
      new Request("http://localhost/test", {
        headers: { "x-request-id": "req-87654321" },
      }),
    );
    expect(fromRequestId).toBe("req-87654321");

    const generated = resolveCorrelationId(
      new Request("http://localhost/test"),
    );
    expect(generated).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const response = withCorrelationHeader(
      NextResponse.json({ ok: true }),
      "corr-12345678",
    );
    expect(response.headers.get(CORRELATION_ID_HEADER)).toBe("corr-12345678");
  });
});

describe("audit retention", () => {
  it("usa 365 dias por padrão e aceita override configurável válido", () => {
    expect(getAuditRetentionDays(undefined)).toBe(DEFAULT_AUDIT_RETENTION_DAYS);
    expect(getAuditRetentionDays("180")).toBe(180);
    expect(getAuditRetentionDays("0")).toBe(365);
    expect(getAuditRetentionDays("99999")).toBe(365);
    expect(getAuditRetentionDays("abc")).toBe(365);

    const createdAt = new Date("2026-01-01T00:00:00.000Z");
    const retainUntil = computeRetainUntil(createdAt, 365);
    expect(retainUntil.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });
});

describe("audit metadata sanitization", () => {
  it("remove senhas, tokens, segredos, PII e conteúdo de documentos", () => {
    const sanitized = sanitizeAuditMetadata({
      from: "ACTIVE",
      to: "SUSPENDED",
      reason: "Pendência cadastral",
      password: "SuperSecretPassword123!",
      passwordHash: "scrypt$abc$def",
      accessToken:
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.sig",
      authorization: "Bearer secret-token-value",
      cookie: "supplyhub_session=rawtoken",
      apiSecret: "0123456789abcdef0123456789abcdef",
      email: "user@empresa.com.br",
      phone: "11999998888",
      cnpj: "11222333000181",
      documentContent: "Conteúdo integral do contrato social...",
      fileBase64: "data:application/pdf;base64,JVBERi0xLjQ=",
      nested: {
        safeCount: 3,
        magicToken: "mt_abc123def456",
        inlineJwt:
          "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjMifQ.signature123",
        inlineBearer: "Bearer 1234567890abcdef",
      },
    });

    expect(sanitized).toEqual({
      from: "ACTIVE",
      to: "SUSPENDED",
      reason: "Pendência cadastral",
      nested: {
        safeCount: 3,
        inlineJwt: "[REDACTED]",
        inlineBearer: "[REDACTED]",
      },
    });

    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("SuperSecretPassword123");
    expect(serialized).not.toContain("user@empresa.com.br");
    expect(serialized).not.toContain("11222333000181");
    expect(serialized).not.toContain("contrato social");
    expect(serialized).not.toContain("rawtoken");
  });

  it("redige e-mails, senhas, tokens e PII embutidos em strings livres sem corromper texto seguro", () => {
    const sanitized = sanitizeAuditMetadata({
      reason:
        'Suspensão solicitada por qa@fornecedor.test com senha=MinhaSenha123! e password: "segredo local", token=abc_987, CPF 123.456.789-01, CNPJ 12.345.678/0001-90 e tel (11) 98765-4321',
      note: "Autorização Bearer meu-token-secreto e contato +55 11 91234-5678",
      safeRef: "Protocolo 2026-0041 (123e4567-e89b-12d3-a456-426614174000)",
    });

    const reason = sanitized.reason as string;
    expect(reason).not.toContain("qa@fornecedor.test");
    expect(reason).not.toContain("MinhaSenha123");
    expect(reason).not.toContain("segredo local");
    expect(reason).not.toContain("abc_987");
    expect(reason).not.toContain("123.456.789-01");
    expect(reason).not.toContain("12.345.678/0001-90");
    expect(reason).not.toContain("98765-4321");
    expect(reason).toContain("[REDACTED]");

    const note = sanitized.note as string;
    expect(note).not.toContain("meu-token-secreto");
    expect(note).not.toContain("91234-5678");
    expect(note).toContain("[REDACTED]");

    expect(sanitized.safeRef).toBe(
      "Protocolo 2026-0041 (123e4567-e89b-12d3-a456-426614174000)",
    );

    const prose = sanitizeAuditMetadata({
      basicProse: "Basic checkout failed during onboarding",
      bearerProse: "Falha na autenticação Bearer durante a integração",
      basicCred: "Header Basic dXNlcjpzZWNyZXQ= rejeitado",
      basicShort: "Header Basic YTpi e Bearer abc12 rejeitados",
      basicUnpadded: "Header Basic dXNlcjpwYXNz rejeitado",
      dataUriProse:
        "Anexo data:image/png;base64,iVBORw0KGgo= recebido na revisão",
      dataUriMultiline:
        "Anexo data:image/png;base64,iVBORw0KGgo=\nAAAA1234==\nrecebido na revisão",
    });
    expect(prose.basicProse).toBe("Basic checkout failed during onboarding");
    expect(prose.bearerProse).toBe(
      "Falha na autenticação Bearer durante a integração",
    );
    expect(prose.basicCred).toBe("Header [REDACTED] rejeitado");
    expect(prose.basicShort).toBe("Header [REDACTED] e [REDACTED] rejeitados");
    expect(prose.basicUnpadded).toBe("Header [REDACTED] rejeitado");
    expect(prose.dataUriProse).toBe("Anexo [REDACTED] recebido na revisão");
    expect(prose.dataUriMultiline).toBe(
      "Anexo [REDACTED]\nrecebido na revisão",
    );
  });

  it("trunca strings longas sem partir emojis (pares substitutos) e limita profundidade", () => {
    const emojiBoundary = `${"a".repeat(255)}🚨extra`;
    const sanitized = sanitizeAuditMetadata({
      longText: "a".repeat(400),
      emojiBoundary,
      deep: { l1: { l2: { l3: { l4: "too-deep" } } } },
    });
    expect((sanitized.longText as string).length).toBeLessThanOrEqual(257);
    expect(sanitized.emojiBoundary).toBe(`${"a".repeat(255)}🚨…`);
    expect((sanitized.emojiBoundary as string).isWellFormed()).toBe(true);
    expect(JSON.stringify(sanitized.deep)).not.toContain("too-deep");
  });
});

describe("buildAuditRecord", () => {
  it("gera registro versionado com campos obrigatórios e sem dados sensíveis", () => {
    const createdAt = new Date("2026-06-01T12:00:00.000Z");
    const record = buildAuditRecord({
      organizationId: "11111111-1111-4111-8111-111111111111",
      actorUserId: "22222222-2222-4222-8222-222222222222",
      action: "organization.suspended",
      entityType: "organization",
      entityId: "11111111-1111-4111-8111-111111111111",
      outcome: "SUCCESS",
      source: "ADMIN",
      correlationId: "corr-test-1234",
      ip: "203.0.113.10",
      metadata: {
        from: "ACTIVE",
        to: "SUSPENDED",
        password: "never-store-this",
      },
      createdAt,
    });

    expect(record).toMatchObject({
      schemaVersion: AUDIT_SCHEMA_VERSION,
      organizationId: "11111111-1111-4111-8111-111111111111",
      actorUserId: "22222222-2222-4222-8222-222222222222",
      action: "organization.suspended",
      entityType: "organization",
      entityId: "11111111-1111-4111-8111-111111111111",
      correlationId: "corr-test-1234",
      outcome: "SUCCESS",
      source: "ADMIN",
      ip: "203.0.113.10",
      metadata: { from: "ACTIVE", to: "SUSPENDED" },
      createdAt,
    });
    expect(record.retainUntil).toBeInstanceOf(Date);
    expect((record.retainUntil as Date).getTime()).toBeGreaterThan(
      createdAt.getTime(),
    );
  });
});
