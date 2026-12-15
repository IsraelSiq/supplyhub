import { z } from "zod";
import { AuthError } from "@/modules/auth-orgs/errors";

export function requestId(value: string) {
  const result = z.uuid().safeParse(value);
  if (!result.success) throw new AuthError(404, "Registro não encontrado.");
  return result.data;
}

export function magicIp(headers: Headers) {
  if (process.env.VERCEL === "1")
    return headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (process.env.TRUST_PROXY === "1")
    return (
      headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      headers.get("x-real-ip")?.trim()
    );
}

export const awardInput = z.object({
  mode: z.enum(["single", "split"]),
  expected: z.record(z.uuid(), z.uuid()),
});
export const statusInput = z.object({
  status: z.enum(["CONFIRMED", "INVOICED", "SHIPPED", "DELIVERED"]),
});
export const sideInput = z.enum(["buyer", "supplier"]).default("buyer");
