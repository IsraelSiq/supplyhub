// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModerationRow } from "@/modules/admin/moderation";
import { ModerationTable } from "./moderation-table";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

function row(overrides: Partial<ModerationRow> = {}): ModerationRow {
  return {
    id: "org-1",
    publicProfileReviewStatus: "PENDING",
    publicProfileSlug: "vetsul-distribuidora",
    publicProfileUpdatedAt: "2026-12-21T17:00:00.000Z",
    legalName: "Distribuidora VetSul Ltda",
    tradeName: "VetSul Distribuidora",
    cnpj: "12345678000190",
    isBuyer: false,
    isSupplier: true,
    status: "ACTIVE",
    state: "RS",
    city: "Porto Alegre",
    email: "contato@vetsul.example",
    createdAt: new Date("2026-12-21T16:00:00.000Z"),
    members: 1,
    offers: 2,
    documents: { PENDING: 0, APPROVED: 1, REJECTED: 0, EXPIRED: 0 },
    verification: { label: "Verificada com documentos", tone: "success" },
    ...overrides,
  };
}

function clickReview() {
  const open = vi.spyOn(window, "open").mockImplementation(() => null);
  fireEvent.click(screen.getByRole("button", { name: "Revisar conteúdo" }));
  return open;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("ModerationTable", () => {
  it("shows the conflict warning and refreshes the queue when profile moderation is stale", async () => {
    const message =
      "A vitrine foi alterada após a prévia carregada. Atualize a moderação antes de decidir.";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: message }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ModerationTable rows={[row()]} currentOrganizationId="admin-org" />,
    );
    const open = clickReview();
    expect(open).toHaveBeenCalledWith(
      "/vitrine/vetsul-distribuidora?preview=1",
      "_blank",
    );
    fireEvent.click(screen.getByRole("button", { name: "Aprovar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/admin/supplier-profiles/org-1",
      expect.objectContaining({
        method: "PATCH",
        body: expect.stringContaining("2026-12-21T17:00:00.000Z"),
      }),
    );
    expect(
      screen.queryByText(/vitrine de vetsul distribuidora: aprovada/i),
    ).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Aprovar" })).toBeDisabled(),
    );
  });

  it("requires a fresh content review when the profile version changes", () => {
    const { rerender } = render(
      <ModerationTable rows={[row()]} currentOrganizationId="admin-org" />,
    );
    const approve = screen.getByRole("button", { name: "Aprovar" });
    expect(approve).toBeDisabled();

    clickReview();
    expect(screen.getByRole("button", { name: "Aprovar" })).toBeEnabled();

    rerender(
      <ModerationTable
        rows={[row({ publicProfileUpdatedAt: "2026-12-21T17:05:00.000Z" })]}
        currentOrganizationId="admin-org"
      />,
    );
    expect(screen.getByRole("button", { name: "Aprovar" })).toBeDisabled();
    expect(
      screen.getByText("Abra a revisão do conteúdo para decidir."),
    ).toBeInTheDocument();
  });
});
