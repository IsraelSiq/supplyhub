// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DataInventoryEntry,
  LgpdRequestSummary,
  LgpdRetentionPolicy,
} from "./index";
import { PrivacyPanel } from "./privacy-panel";

const router = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

const POLICY: LgpdRetentionPolicy = {
  auditRetentionDays: 365,
  fiscalRetentionDays: 1825,
  priceHistoryRetentionDays: 365,
  responseDeadlineDays: 15,
  exportRetentionDays: 15,
  provisional: true,
};

const INVENTORY: readonly DataInventoryEntry[] = [
  {
    category: "Identificação de usuários",
    tables: ["users", "memberships"],
    legalBasis: "Execução de contrato",
    purpose: "Autenticação e controle de acesso",
    retentionRule: "Anonimizado sob solicitação do titular",
    anonymizationRule: "Substituição de nome/e-mail e revogação de sessões",
  },
];

function makeRequest(
  overrides: Partial<LgpdRequestSummary> = {},
): LgpdRequestSummary {
  return {
    id: "req-1",
    organizationId: "org-1",
    requesterUserId: "user-1",
    subjectUserId: "user-1",
    type: "EXPORT",
    scope: "USER",
    status: "COMPLETED",
    reason: null,
    resolutionNote: "Exportação gerada em storage privado.",
    dueAt: "2027-01-05T00:00:00.000Z",
    exportAvailable: true,
    exportDownloadUrl: "/api/lgpd/requests/req-1/export",
    exportExpiresAt: "2027-01-05T00:00:00.000Z",
    completedAt: "2026-12-21T00:00:00.000Z",
    createdAt: "2026-12-21T00:00:00.000Z",
    updatedAt: "2026-12-21T00:00:00.000Z",
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("PrivacyPanel", () => {
  it("limpa controles e links de exportação e redireciona ao login após anonimização individual", async () => {
    const exportRequest = makeRequest({
      id: "req-export",
      type: "EXPORT",
      scope: "USER",
      status: "COMPLETED",
      exportAvailable: true,
      exportDownloadUrl: "/api/lgpd/requests/req-export/export",
    });
    const anonymizationRequest = makeRequest({
      id: "req-anon",
      type: "ANONYMIZATION",
      scope: "USER",
      status: "OPEN",
      exportAvailable: false,
      exportDownloadUrl: null,
      exportExpiresAt: null,
      completedAt: null,
      resolutionNote: null,
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          request: {
            ...anonymizationRequest,
            status: "COMPLETED",
            completedAt: "2026-12-21T05:00:00.000Z",
            resolutionNote: "Titular anonimizado.",
          },
          sessionRevoked: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <PrivacyPanel
        initialRequests={[anonymizationRequest, exportRequest]}
        policy={POLICY}
        inventory={INVENTORY}
        canManageOrganization={false}
        organizationName="Clínica Exemplo"
        currentUserId="user-1"
      />,
    );

    expect(
      screen.getByRole("link", { name: "Baixar exportação segura (JSON)" }),
    ).toHaveAttribute("href", "/api/lgpd/requests/req-export/export");
    expect(
      screen.getByRole("button", { name: "Registrar solicitação" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirmar anonimização irreversível",
      }),
    );

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login"));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/lgpd/requests/req-anon/anonymize",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true }),
      },
    );

    expect(
      screen.queryByRole("link", { name: "Baixar exportação segura (JSON)" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Registrar solicitação" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Confirmar anonimização irreversível",
      }),
    ).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/sessão encerrada/i);
    expect(
      screen.getByRole("link", { name: "Ir para o login" }),
    ).toHaveAttribute("href", "/login");
  });

  it("limpa controles e redireciona ao login após anonimização organizacional", async () => {
    const orgAnonRequest = makeRequest({
      id: "req-org-anon",
      type: "ANONYMIZATION",
      scope: "ORGANIZATION",
      status: "OPEN",
      subjectUserId: null,
      exportAvailable: false,
      exportDownloadUrl: null,
      exportExpiresAt: null,
      completedAt: null,
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          request: {
            ...orgAnonRequest,
            status: "COMPLETED",
            completedAt: "2026-12-21T05:00:00.000Z",
          },
          sessionRevoked: true,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <PrivacyPanel
        initialRequests={[orgAnonRequest]}
        policy={POLICY}
        inventory={INVENTORY}
        canManageOrganization
        organizationName="Clínica Exemplo"
        currentUserId="owner-1"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirmar anonimização irreversível",
      }),
    );

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/login"));
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Registrar solicitação" }),
    ).toBeNull();
  });

  it("mantém a sessão do gestor ao anonimizar outro membro e oculta links de exportação daquele membro", async () => {
    const memberExport = makeRequest({
      id: "req-member-export",
      requesterUserId: "member-2",
      subjectUserId: "member-2",
      type: "EXPORT",
      scope: "USER",
      status: "COMPLETED",
      exportAvailable: true,
      exportDownloadUrl: "/api/lgpd/requests/req-member-export/export",
    });
    const memberAnon = makeRequest({
      id: "req-member-anon",
      requesterUserId: "member-2",
      subjectUserId: "member-2",
      type: "ANONYMIZATION",
      scope: "USER",
      status: "OPEN",
      exportAvailable: false,
      exportDownloadUrl: null,
      exportExpiresAt: null,
      completedAt: null,
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          request: {
            ...memberAnon,
            status: "COMPLETED",
            completedAt: "2026-12-21T05:00:00.000Z",
          },
          sessionRevoked: false,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <PrivacyPanel
        initialRequests={[memberAnon, memberExport]}
        policy={POLICY}
        inventory={INVENTORY}
        canManageOrganization
        organizationName="Clínica Exemplo"
        currentUserId="owner-1"
      />,
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirmar anonimização irreversível",
      }),
    );

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        /Anonimização concluída/i,
      ),
    );
    expect(router.replace).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("link", { name: "Baixar exportação segura (JSON)" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Registrar solicitação" }),
    ).toBeInTheDocument();
  });
});
