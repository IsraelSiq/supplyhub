import { describe, expect, it } from "vitest";
import { runWithCorrelationId } from "@/modules/audit";
import {
  createStructuredLogger,
  sanitizeOperationalError,
  type StructuredLogEntry,
} from "./logger";

describe("structured logger", () => {
  it("propagates correlationId and strips tokens, secrets, documents, and PII", () => {
    const entries: { entry: StructuredLogEntry; serialized: string }[] = [];
    const logger = createStructuredLogger({
      component: "outbox-worker",
      clock: () => new Date("2026-07-01T12:00:00.000Z"),
      sink: (entry, serialized) => entries.push({ entry, serialized }),
    });

    runWithCorrelationId("corr-12345678", () => {
      logger.error("worker.job.dead_lettered", {
        jobId: "job-1",
        token: "secret-magic-token-123",
        apiKey: "re_live_1234567890",
        recipientEmail: "fornecedor@empresa.com.br",
        phone: "(11) 99999-8888",
        cpf: "123.456.789-00",
        documentContent: "JVBERi0xLjQK...",
        reason:
          "Falha ao enviar para contato@empresa.com.br com Bearer abc123token e CNPJ 12.345.678/0001-99",
      });
    });

    expect(entries).toHaveLength(1);
    const { entry, serialized } = entries[0];
    expect(entry).toMatchObject({
      timestamp: "2026-07-01T12:00:00.000Z",
      level: "error",
      component: "outbox-worker",
      event: "worker.job.dead_lettered",
      correlationId: "corr-12345678",
    });
    expect(entry.fields).not.toHaveProperty("token");
    expect(entry.fields).not.toHaveProperty("apiKey");
    expect(entry.fields).not.toHaveProperty("recipientEmail");
    expect(entry.fields).not.toHaveProperty("phone");
    expect(entry.fields).not.toHaveProperty("cpf");
    expect(entry.fields).not.toHaveProperty("documentContent");
    expect(serialized).not.toContain("secret-magic-token-123");
    expect(serialized).not.toContain("re_live_1234567890");
    expect(serialized).not.toContain("contato@empresa.com.br");
    expect(serialized).not.toContain("abc123token");
    expect(serialized).not.toContain("12.345.678/0001-99");
    expect(entry.fields.reason).toContain("[REDACTED]");
  });

  it("sanitizes operational errors without leaking secrets or emails", () => {
    const cleaned = sanitizeOperationalError(
      new Error("SMTP auth failed for user@example.com password=supersecret"),
    );
    expect(cleaned).not.toContain("user@example.com");
    expect(cleaned).not.toContain("supersecret");
    expect(cleaned).toContain("[REDACTED]");
  });

  it("redacts unformatted digits-only CPF, CNPJ, and phone numbers in operational errors", () => {
    const uuid = "123e4567-e89b-12d3-a456-426614174000";
    const cleaned = sanitizeOperationalError(
      `Falha HTTP 503 para CPF 12345678901, CNPJ 12345678000199, tel 11987654321, fixo 1133334444 e whats 5511987654321 (ref ${uuid})`,
    );
    expect(cleaned).not.toContain("12345678901");
    expect(cleaned).not.toContain("12345678000199");
    expect(cleaned).not.toContain("11987654321");
    expect(cleaned).not.toContain("1133334444");
    expect(cleaned).not.toContain("5511987654321");
    expect(cleaned).toContain("HTTP 503");
    expect(cleaned).toContain(uuid);
    expect(cleaned).toContain("[REDACTED]");
  });
});
