import { describe, expect, it } from "vitest";
import { createRequisitionInput, requisitionDecisionInput } from "./input";

describe("purchase requisition input validation", () => {
  it("accepts valid catalog and free-text items with optional cost center", () => {
    const parsed = createRequisitionInput.parse({
      title: "Reposição de insumos",
      justification: "Estoque mínimo atingido no almoxarifado.",
      costCenter: "CC-101",
      urgency: "HIGH",
      deliveryCep: "01001-000",
      deliveryState: "SP",
      deliveryCity: "São Paulo",
      items: [
        {
          productId: "11111111-1111-4111-8111-111111111111",
          quantity: 12.5,
          unit: "UN",
        },
        {
          description: "Caixa organizadora 40L",
          specifications: "Plástico reforçado com tampa",
          quantity: 4,
          unit: "UN",
        },
      ],
    });
    expect(parsed.deliveryCep).toBe("01001000");
    expect(parsed.submit).toBe(false);
    expect(parsed.items).toHaveLength(2);
  });

  it("rejects free-text items without description and non-positive or >3-decimal quantities", () => {
    expect(
      createRequisitionInput.safeParse({
        title: "Compra",
        justification: "Justificativa válida.",
        items: [{ description: "ab", quantity: 1 }],
      }).success,
    ).toBe(false);

    expect(
      createRequisitionInput.safeParse({
        title: "Compra",
        justification: "Justificativa válida.",
        items: [{ description: "Item livre válido", quantity: 0 }],
      }).success,
    ).toBe(false);

    expect(
      createRequisitionInput.safeParse({
        title: "Compra",
        justification: "Justificativa válida.",
        items: [{ description: "Item livre válido", quantity: 1.2345 }],
      }).success,
    ).toBe(false);
  });

  it("rejects mismatched delivery CEP and UF", () => {
    const result = createRequisitionInput.safeParse({
      title: "Compra SP",
      justification: "Entrega na matriz.",
      deliveryCep: "01001000",
      deliveryState: "RJ",
      items: [{ description: "Luvas nitrílicas", quantity: 10 }],
    });
    expect(result.success).toBe(false);
  });

  it("requires a reason when rejecting and allows optional reason when approving", () => {
    expect(
      requisitionDecisionInput.safeParse({ decision: "APPROVE" }).success,
    ).toBe(true);
    expect(
      requisitionDecisionInput.safeParse({ decision: "REJECT" }).success,
    ).toBe(false);
    expect(
      requisitionDecisionInput.safeParse({
        decision: "REJECT",
        reason: "  ",
      }).success,
    ).toBe(false);
    expect(
      requisitionDecisionInput.safeParse({
        decision: "REJECT",
        reason: "Fora do orçamento previsto para o trimestre.",
      }).success,
    ).toBe(true);
  });
});
