import { expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password";

it("armazena apenas hashes com salts independentes e verifica a senha", async () => {
  const password = "Uma senha longa que inclui espaços ";
  const hash = await hashPassword(password);
  expect(hash).not.toContain(password);
  expect(hash).not.toBe(await hashPassword(password));
  expect(await verifyPassword(password, hash)).toBe(true);
  expect(await verifyPassword(password.trim(), hash)).toBe(false);
  expect(await verifyPassword(password)).toBe(false);
  expect(await verifyPassword(password, "invalid")).toBe(false);
}, 15_000);
