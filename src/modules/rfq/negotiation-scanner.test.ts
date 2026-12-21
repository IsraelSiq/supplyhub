import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
import { scanAttachment } from "./negotiation-attachments";

vi.mock("server-only", () => ({}));
vi.mock("node:child_process", { spy: true });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("rejects encrypted PDFs that ClamAV would otherwise skip", async () => {
  vi.stubEnv("RFQ_ATTACHMENT_CLAMAV", "1");
  vi.mocked(spawn).mockImplementation((_command, args) => {
    const scanner = new EventEmitter();
    const stdin = new EventEmitter();
    Object.assign(stdin, {
      end(bytes: Uint8Array) {
        const isEncrypted = Buffer.from(bytes).includes("/Encrypt");
        const alertEncrypted =
          Array.isArray(args) && args.includes("--alert-encrypted-doc=yes");
        queueMicrotask(() =>
          scanner.emit("close", isEncrypted && alertEncrypted ? 1 : 0),
        );
      },
    });
    return Object.assign(scanner, { stdin }) as unknown as ReturnType<
      typeof spawn
    >;
  });

  const pdf = (contents: string) => Buffer.from(`%PDF-1.7\n${contents}`);
  expect(await scanAttachment(pdf("/Encrypt 1 0 R"), "application/pdf")).toBe(
    "REJECTED",
  );
  expect(await scanAttachment(pdf("clear"), "application/pdf")).toBe("CLEAN");
});
