// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FiscalReconciliationPanel } from "./fiscal-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

it("accepts a grouped DANFE key without truncating it before validation", () => {
  render(
    <FiscalReconciliationPanel
      orderId="order"
      side="buyer"
      report={{
        documents: [],
        documentIds: [],
        receiptIds: [],
        comparison: [],
        revision: "revision",
        decisions: [],
        canUpload: true,
        canDecide: true,
        canResolve: true,
      }}
      attachments={[{ id: "attachment", label: "DANFE" }]}
    />,
  );
  fireEvent.click(screen.getByText("Vincular nota fiscal anexada"));
  const input = screen.getByRole("textbox", { name: /chave de acesso/i });
  const groups = Array.from({ length: 11 }, (_, index) =>
    String(index).padStart(4, "0"),
  );
  expect(input).not.toHaveAttribute("maxlength");
  fireEvent.input(input, { target: { value: groups.join(" ") } });
  expect(input).toHaveValue(groups.join(""));
  expect(input).toBeValid();
});
