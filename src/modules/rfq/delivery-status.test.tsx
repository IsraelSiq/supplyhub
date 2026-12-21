// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RfqDeliveryStatus } from "./delivery-status";

describe("RfqDeliveryStatus", () => {
  it("highlights failed email deliveries with sanitized error details for the buyer", () => {
    render(
      <RfqDeliveryStatus
        deliveries={[
          {
            inviteId: "inv-1",
            supplierName: "VetSul Distribuidora",
            inviteStatus: "PENDING",
            emailStatus: "SENT",
            attempts: 1,
            maxAttempts: 5,
            lastError: null,
            sentAt: new Date("2026-07-01T12:00:00.000Z"),
            failedAt: null,
          },
          {
            inviteId: "inv-2",
            supplierName: "Brasil Suprimentos",
            inviteStatus: "PENDING",
            emailStatus: "FAILED",
            attempts: 5,
            maxAttempts: 5,
            lastError: "Resend retornou HTTP 503.",
            sentAt: null,
            failedAt: new Date("2026-07-01T12:15:00.000Z"),
          },
        ]}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      /1 convite por e-mail não pôde ser entregue/i,
    );
    expect(screen.getByText("VetSul Distribuidora")).toBeInTheDocument();
    expect(screen.getByText("E-mail enviado")).toBeInTheDocument();
    expect(screen.getByText("Brasil Suprimentos")).toBeInTheDocument();
    expect(screen.getByText("Falha no envio")).toBeInTheDocument();
    expect(screen.getByText(/Resend retornou HTTP 503\./)).toBeInTheDocument();
    expect(screen.getByText(/5\/5 tentativas/)).toBeInTheDocument();
  });
});
