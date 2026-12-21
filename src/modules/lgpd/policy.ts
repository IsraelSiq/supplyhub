import { getAuditRetentionDays } from "@/modules/audit";

const DAY_MS = 86_400_000;

export const DEFAULT_LGPD_FISCAL_RETENTION_DAYS = 1825; // 5 years (provisional)
export const MIN_LGPD_FISCAL_RETENTION_DAYS = 365;
export const MAX_LGPD_FISCAL_RETENTION_DAYS = 7300;

export const DEFAULT_LGPD_RESPONSE_DEADLINE_DAYS = 15; // Art. 19 II LGPD
export const MIN_LGPD_RESPONSE_DEADLINE_DAYS = 1;
export const MAX_LGPD_RESPONSE_DEADLINE_DAYS = 60;

export const DEFAULT_LGPD_EXPORT_RETENTION_DAYS = 15;
export const MIN_LGPD_EXPORT_RETENTION_DAYS = 1;
export const MAX_LGPD_EXPORT_RETENTION_DAYS = 90;

export const DEFAULT_LGPD_PRICE_HISTORY_RETENTION_DAYS = 365;
export const MIN_LGPD_PRICE_HISTORY_RETENTION_DAYS = 30;
export const MAX_LGPD_PRICE_HISTORY_RETENTION_DAYS = 1825;

function parseBoundedDays(
  envValue: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (!envValue) return fallback;
  const parsed = Number.parseInt(envValue.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

export function getLgpdFiscalRetentionDays(
  envValue: string | undefined = process.env.LGPD_FISCAL_RETENTION_DAYS,
): number {
  return parseBoundedDays(
    envValue,
    DEFAULT_LGPD_FISCAL_RETENTION_DAYS,
    MIN_LGPD_FISCAL_RETENTION_DAYS,
    MAX_LGPD_FISCAL_RETENTION_DAYS,
  );
}

export function getLgpdResponseDeadlineDays(
  envValue: string | undefined = process.env.LGPD_RESPONSE_DEADLINE_DAYS,
): number {
  return parseBoundedDays(
    envValue,
    DEFAULT_LGPD_RESPONSE_DEADLINE_DAYS,
    MIN_LGPD_RESPONSE_DEADLINE_DAYS,
    MAX_LGPD_RESPONSE_DEADLINE_DAYS,
  );
}

export function getLgpdExportRetentionDays(
  envValue: string | undefined = process.env.LGPD_EXPORT_RETENTION_DAYS,
): number {
  return parseBoundedDays(
    envValue,
    DEFAULT_LGPD_EXPORT_RETENTION_DAYS,
    MIN_LGPD_EXPORT_RETENTION_DAYS,
    MAX_LGPD_EXPORT_RETENTION_DAYS,
  );
}

export function getLgpdPriceHistoryRetentionDays(
  envValue: string | undefined = process.env.LGPD_PRICE_HISTORY_RETENTION_DAYS,
): number {
  return parseBoundedDays(
    envValue,
    DEFAULT_LGPD_PRICE_HISTORY_RETENTION_DAYS,
    MIN_LGPD_PRICE_HISTORY_RETENTION_DAYS,
    MAX_LGPD_PRICE_HISTORY_RETENTION_DAYS,
  );
}

export function computeLgpdDueAt(
  createdAt: Date = new Date(),
  deadlineDays: number = getLgpdResponseDeadlineDays(),
): Date {
  const days = parseBoundedDays(
    String(deadlineDays),
    DEFAULT_LGPD_RESPONSE_DEADLINE_DAYS,
    MIN_LGPD_RESPONSE_DEADLINE_DAYS,
    MAX_LGPD_RESPONSE_DEADLINE_DAYS,
  );
  return new Date(createdAt.getTime() + days * DAY_MS);
}

export function computeLgpdExportRetainUntil(
  createdAt: Date = new Date(),
  exportRetentionDays: number = getLgpdExportRetentionDays(),
): Date {
  const days = parseBoundedDays(
    String(exportRetentionDays),
    DEFAULT_LGPD_EXPORT_RETENTION_DAYS,
    MIN_LGPD_EXPORT_RETENTION_DAYS,
    MAX_LGPD_EXPORT_RETENTION_DAYS,
  );
  return new Date(createdAt.getTime() + days * DAY_MS);
}

export function computeFiscalRetainUntil(
  referenceDate: Date,
  fiscalRetentionDays: number = getLgpdFiscalRetentionDays(),
): Date {
  const days = parseBoundedDays(
    String(fiscalRetentionDays),
    DEFAULT_LGPD_FISCAL_RETENTION_DAYS,
    MIN_LGPD_FISCAL_RETENTION_DAYS,
    MAX_LGPD_FISCAL_RETENTION_DAYS,
  );
  return new Date(referenceDate.getTime() + days * DAY_MS);
}

export function computePriceHistoryRetainUntil(
  referenceDate: Date,
  priceHistoryRetentionDays: number = getLgpdPriceHistoryRetentionDays(),
): Date {
  const days = parseBoundedDays(
    String(priceHistoryRetentionDays),
    DEFAULT_LGPD_PRICE_HISTORY_RETENTION_DAYS,
    MIN_LGPD_PRICE_HISTORY_RETENTION_DAYS,
    MAX_LGPD_PRICE_HISTORY_RETENTION_DAYS,
  );
  return new Date(referenceDate.getTime() + days * DAY_MS);
}

export type LgpdRetentionPolicy = {
  provisional: true;
  auditRetentionDays: number;
  fiscalRetentionDays: number;
  responseDeadlineDays: number;
  exportRetentionDays: number;
  priceHistoryRetentionDays: number;
};

export function getLgpdRetentionPolicy(): LgpdRetentionPolicy {
  return {
    provisional: true,
    auditRetentionDays: getAuditRetentionDays(),
    fiscalRetentionDays: getLgpdFiscalRetentionDays(),
    responseDeadlineDays: getLgpdResponseDeadlineDays(),
    exportRetentionDays: getLgpdExportRetentionDays(),
    priceHistoryRetentionDays: getLgpdPriceHistoryRetentionDays(),
  };
}

export type DataInventoryEntry = {
  category: string;
  tables: readonly string[];
  legalBasis: string;
  purpose: string;
  retentionRule: string;
  anonymizationRule: string;
};

export const LGPD_DATA_INVENTORY: readonly DataInventoryEntry[] = [
  {
    category: "Identificação e acesso do titular",
    tables: ["users", "memberships", "supplyhub_auth.*"],
    legalBasis: "Execução de contrato (Art. 7º, V)",
    purpose:
      "Autenticação, controle de acesso por papel (RBAC) e operação B2B.",
    retentionRule: "Durante o vínculo ativo; encerrável mediante solicitação.",
    anonymizationRule:
      "Nome, e-mail e telefone são substituídos por marcadores não identificáveis; credenciais, tentativas de login e sessões são removidas/revogadas.",
  },
  {
    category: "Cadastro e contatos da organização PJ",
    tables: [
      "organizations",
      "organization_addresses",
      "supplier_coverage_areas",
      "organization_documents",
    ],
    legalBasis:
      "Execução de contrato (Art. 7º, V) e obrigação legal/regulatória (Art. 7º, II)",
    purpose: "Cadastro PJ, elegibilidade de entrega, moderação e conformidade.",
    retentionRule:
      "Enquanto a conta estiver ativa; razão social e CNPJ preservados por 5 anos se houver pedidos/documentos fiscais.",
    anonymizationRule:
      "Contatos diretos (e-mail, telefone, WhatsApp, endereço) são removidos e a organização é suspensa; razão social e CNPJ permanecem imutáveis enquanto houver obrigação fiscal.",
  },
  {
    category: "Cotações, propostas e catálogo do fornecedor",
    tables: [
      "supplier_offers",
      "rfqs",
      "rfq_items",
      "rfq_invites",
      "quotes",
      "quote_items",
    ],
    legalBasis:
      "Execução de contrato e procedimentos preliminares (Art. 7º, V)",
    purpose: "Negociação comercial B2B e rastreabilidade de propostas.",
    retentionRule:
      "Preservados quando vinculados a pedidos; demais registros sujeitos à retenção contratual.",
    anonymizationRule:
      "Vínculos pessoais são desvinculados via anonimização do titular sem quebrar a integridade referencial de cotações e pedidos.",
  },
  {
    category: "Pedidos de compra e snapshots fiscais",
    tables: ["purchase_orders", "purchase_order_items"],
    legalBasis:
      "Cumprimento de obrigação legal/fiscal (Art. 7º, II) e exercício regular de direitos (Art. 7º, VI)",
    purpose:
      "Comprovação comercial, fiscal e contábil de compras, condições fechadas, notas e boletos.",
    retentionRule:
      "Imutáveis pelo prazo fiscal configurável (padrão provisório: 5 anos / 1825 dias).",
    anonymizationRule:
      "Nunca alterados nem excluídos durante o prazo de retenção fiscal/legal.",
  },
  {
    category: "Histórico de preços públicos e próprios por produto",
    tables: ["product_price_snapshots"],
    legalBasis:
      "Execução de contrato (Art. 7º, V), obrigação legal/fiscal para pedidos (Art. 7º, II) e legítimo interesse comercial para preços públicos (Art. 7º, IX)",
    purpose:
      "Análise de tendência e comparabilidade histórica de preços públicos e propostas/pedidos da própria organização.",
    retentionRule:
      "Ofertas públicas e cotações próprias retidas por prazo configurável (padrão provisório: 365 dias); snapshots de pedidos comprados seguem o prazo fiscal (5 anos / 1825 dias).",
    anonymizationRule:
      "Na anonimização da organização, snapshots de ofertas públicas e cotações próprias são excluídos; snapshots de pedidos comprados são preservados apenas enquanto houver obrigação fiscal ativa.",
  },
  {
    category: "Trilha de auditoria e solicitações LGPD",
    tables: ["audit_logs", "lgpd_requests", "private_storage_objects"],
    legalBasis:
      "Cumprimento de obrigação legal (Art. 7º, II) e prevenção à fraude/segurança (Art. 7º, IX)",
    purpose:
      "Comprovação de conformidade, rastreabilidade sem PII e entrega segura de exportações.",
    retentionRule:
      "Auditoria imutável por 1 ano (padrão provisório: 365 dias); exportações no storage privado expiram em 15 dias.",
    anonymizationRule:
      "Metadados de auditoria são sanitizados na gravação (sem PII/segredos) e permanecem imutáveis até o vencimento de retain_until.",
  },
  {
    category: "Governança, proveniência e revisão humana de sugestões de IA",
    tables: ["ai_suggestions", "ai_suggestion_events"],
    legalBasis:
      "Execução de contrato (Art. 7º, V) e legítimo interesse com minimização e revisão humana (Art. 7º, IX)",
    purpose:
      "Rastreabilidade de origem, modelo/versão, confiança e aprovação humana de sugestões sem persistir prompts com PII.",
    retentionRule:
      "Retenção provisória configurável (padrão: 90 dias); apenas hash e resumo minimizado do input são registrados.",
    anonymizationRule:
      "PII, credenciais e dados privados de terceiros são removidos antes do envio a provedores; vínculos com usuários são preservados apenas por ID anonimizável.",
  },
];
