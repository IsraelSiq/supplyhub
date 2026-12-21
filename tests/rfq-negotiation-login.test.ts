import { redirect } from "next/navigation";
import { expect, it, vi } from "vitest";
import BuyerPage from "@/app/cotacoes/[id]/page";
import SupplierPage from "@/app/fornecedores/cotacoes/[inviteId]/page";
import { AuthError } from "@/modules/auth-orgs/errors";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(path);
  }),
}));
vi.mock("@/modules/auth-orgs/http", () => ({
  requireSession: async () => {
    throw new AuthError(401, "Faça login.");
  },
}));

it("keeps the notification destination across buyer and supplier sign-in", async () => {
  const id = "e69f406b-6572-4602-bda2-e720963dfe36";
  const inviteId = "4296fe3d-884d-48c9-bd2a-80089898b519";
  const buyerNext = `/cotacoes/${id}?negociacao=${inviteId}#negociacao`;
  const supplierNext = `/fornecedores/cotacoes/${inviteId}#negociacao`;
  for (const { page, next } of [
    {
      page: () =>
        BuyerPage({
          params: Promise.resolve({ id }),
          searchParams: Promise.resolve({ negociacao: inviteId }),
        }),
      next: buyerNext,
    },
    {
      page: () => SupplierPage({ params: Promise.resolve({ inviteId }) }),
      next: supplierNext,
    },
  ]) {
    await expect(page()).rejects.toThrow("/login");
    const url = new URL(
      vi.mocked(redirect).mock.lastCall![0],
      "http://localhost:3000",
    );
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("next")).toBe(next);
  }
});
