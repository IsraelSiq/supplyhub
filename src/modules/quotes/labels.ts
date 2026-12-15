export const payments = {
  PIX: "PIX",
  BOLETO_A_VISTA: "Boleto à vista",
  BOLETO_FATURADO: "Boleto faturado",
  PARCELADO_B2B: "Parcelamento B2B",
  CARTAO_B2B: "Cartão B2B",
  TRANSFERENCIA: "Transferência",
} as const;

export const availability = {
  AVAILABLE: "Disponível",
  EQUIVALENT: "Equivalente",
  UNAVAILABLE: "Indisponível",
} as const;
export const freight = {
  CIF: "CIF",
  FIXED: "Fixo",
  FOB: "FOB (a combinar)",
} as const;

export function paymentLabel(term: {
  method: keyof typeof payments;
  dueDays: number[];
  installments: number;
  discountBps: number;
  requiresCreditAnalysis: boolean;
  notes?: string | null;
}) {
  return [
    payments[term.method],
    term.dueDays.length ? `${term.dueDays.join("/")}d` : "",
    term.installments > 1 ? `${term.installments}x` : "",
    term.discountBps > 0 ? `${term.discountBps / 100}% de desconto` : "",
    term.requiresCreditAnalysis ? "sujeito à análise de crédito" : "",
    term.notes,
  ]
    .filter(Boolean)
    .join(" · ");
}
