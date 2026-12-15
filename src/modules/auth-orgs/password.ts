import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const settings = { N: 65536, r: 8, p: 2, maxmem: 80 * 1024 * 1024 };
const algorithm = "scrypt-65536-8-2";
const missingCredential = `${algorithm}:${"0".repeat(32)}:${"0".repeat(128)}`;

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, settings, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `${algorithm}:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export async function verifyPassword(password: string, stored?: string) {
  const [version, salt, hash] = (stored ?? missingCredential).split(":");
  if (
    version !== algorithm ||
    !/^[0-9a-f]{32}$/.test(salt) ||
    !/^[0-9a-f]{128}$/.test(hash)
  ) {
    return false;
  }
  const actual = await derive(password, Buffer.from(salt, "hex"));
  return (
    timingSafeEqual(actual, Buffer.from(hash, "hex")) && stored !== undefined
  );
}
