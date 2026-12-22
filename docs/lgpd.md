# Ciclo LGPD e Retenção de Dados — SupplyHub

Este documento registra o inventário inicial de dados pessoais e comerciais do SupplyHub, as bases legais aplicáveis, os prazos provisórios de retenção (configuráveis por variáveis de ambiente) e o ciclo operacional de atendimento a titulares.

> **Aviso de governança:** Os prazos abaixo são **provisórios** para a Fase 1 e devem ser revisados e validados pelo responsável jurídico/DPO antes da entrada em produção definitiva.

## 1. Inventário de dados, finalidades e bases legais

| Categoria                             | Tabelas / escopo                                                                                    | Base legal (LGPD)                                                                  | Finalidade                                                              | Retenção provisória                                                                                           | Tratamento na anonimização                                                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identificação e acesso do titular     | `users`, `memberships`, `supplyhub_auth.*`                                                          | Execução de contrato (Art. 7º, V)                                                  | Autenticação, RBAC e operação da conta                                  | Enquanto o vínculo estiver ativo                                                                              | `name`, `email` e `phone` anonimizados; `auth_credentials` e `auth_login_attempts` removidos; `auth_sessions` revogadas                                         |
| Cadastro e contatos da organização PJ | `organizations`, `organization_addresses`, `supplier_coverage_areas`, `organization_documents`      | Execução de contrato (Art. 7º, V) e obrigação legal/regulatória (Art. 7º, II)      | Cadastro PJ, cobertura de entrega, moderação e conformidade             | Enquanto a conta estiver ativa; razão social e CNPJ preservados por 5 anos se houver pedidos fiscais          | Contatos (`email`, `phone`, `whatsapp`, endereço) removidos, status `SUSPENDED` e sessões revogadas; razão social/CNPJ mantidos se houver retenção fiscal ativa |
| Catálogo, cotações e propostas        | `supplier_offers`, `rfqs`, `rfq_items`, `rfq_invites`, `quotes`, `quote_items`                      | Execução de contrato e procedimentos preliminares (Art. 7º, V)                     | Operação do marketplace B2B e rastreabilidade comercial                 | Conforme vínculo comercial e pedidos associados                                                               | Integridade referencial preservada; identificação pessoal removida no titular                                                                                   |
| Pedidos de compra e snapshots fiscais | `purchase_orders`, `purchase_order_items` (`terms_snapshot`, `invoice_file_key`, `boleto_file_key`) | Obrigação legal/fiscal (Art. 7º, II) e exercício regular de direitos (Art. 7º, VI) | Comprovação comercial, fiscal e contábil                                | **5 anos imutáveis** (`LGPD_FISCAL_RETENTION_DAYS=1825`)                                                      | **Nunca alterados nem excluídos** durante a retenção fiscal                                                                                                     |
| Auditoria e solicitações LGPD         | `audit_logs`, `lgpd_requests`, `private_storage_objects`                                            | Obrigação legal (Art. 7º, II) e segurança/prevenção à fraude (Art. 7º, IX)         | Rastreabilidade de conformidade sem PII e entrega segura de exportações | Auditoria: **1 ano** (`AUDIT_RETENTION_DAYS=365`); Exportações: **15 dias** (`LGPD_EXPORT_RETENTION_DAYS=15`) | `audit_logs` permanece imutável e sem PII até `retain_until`; exportações expiram automaticamente no storage privado                                            |

## 2. Prazos provisórios configuráveis por ambiente

| Variável                            | Padrão          | Limites aceitos | Uso                                                                       |
| ----------------------------------- | --------------- | --------------- | ------------------------------------------------------------------------- |
| `AUDIT_RETENTION_DAYS`              | `365` (1 ano)   | `1` a `3650`    | Define `audit_logs.retain_until`                                          |
| `LGPD_FISCAL_RETENTION_DAYS`        | `1825` (5 anos) | `365` a `7300`  | Define o horizonte de preservação imutável de pedidos e snapshots fiscais |
| `LGPD_RESPONSE_DEADLINE_DAYS`       | `15` (15 dias)  | `1` a `60`      | Define `lgpd_requests.due_at` (Art. 19, II LGPD)                          |
| `LGPD_EXPORT_RETENTION_DAYS`        | `15` (15 dias)  | `1` a `90`      | Define `retain_until` do pacote JSON no storage privado                   |
| `LGPD_PRICE_HISTORY_RETENTION_DAYS` | `365` (1 ano)   | `30` a `1825`   | Define `retain_until` dos snapshots de histórico de preços                |

## 3. Fluxo autenticado de solicitações

- **Endpoints do titular / gestor da organização:**
  - `GET /api/lgpd/policy` — retorna prazos configurados e inventário de dados.
  - `GET /api/lgpd/requests` e `POST /api/lgpd/requests` — lista e abre solicitações (`ACCESS`, `EXPORT`, `CORRECTION`, `ANONYMIZATION`) nos escopos `USER` (qualquer membro autenticado para seus próprios dados) ou `ORGANIZATION` (restrito a `OWNER`/`ADMIN`).
  - `GET /api/lgpd/requests/:id` — acompanha protocolo, status e prazo (`dueAt`).
  - `GET /api/lgpd/requests/:id/export` — download proxy autenticado do pacote JSON salvo no storage privado (`Cache-Control: private, no-store`, revalidação de sessão, tenant, escopo e expiração a cada chamada).
  - `POST /api/lgpd/requests/:id/anonymize` — executa anonimização mediante confirmação explícita (`{ "confirm": true }`).
- **Endpoints administrativos (`PLATFORM_ADMIN`):**
  - `GET /api/admin/lgpd/requests` — visão consolidada com indicador de prazo vencido.
  - `PATCH /api/admin/lgpd/requests/:id` — registra andamento (`IN_PROGRESS`, `COMPLETED`, `REJECTED`) e nota de resolução.
- **Telas:** `/empresa/privacidade` (titular e gestores) e `/admin/privacidade` (administração).

## 4. Garantias de isolamento e auditoria

- **Isolamento multi-tenant:** `lgpd_requests` possui RLS habilitado para `supplyhub_tenant` e todas as consultas e downloads filtram por `organization_id` e escopo/propriedade. Tentativas cross-tenant retornam `404` sem vazar existência do protocolo.
- **Visibilidade no tenant (`0021_fase2_audit_hardening`):** `OWNER` e `ADMIN` podem listar as solicitações da organização. Os demais membros só podem listar as próprias solicitações de escopo `USER`, mesmo que tenham aberto uma solicitação de escopo `ORGANIZATION` antes de perder o papel de gestor. A regra é aplicada na listagem do serviço e na política de leitura do banco.
- **Sem dados de outros titulares/tenants na exportação:** exportações de escopo `USER` incluem apenas dados do próprio usuário na organização ativa (sem credenciais, tokens ou outros membros); exportações de escopo `ORGANIZATION` incluem apenas dados da organização solicitante.
- **Auditoria versionada (`#71`):** abertura, geração de exportação, download, negação de acesso, atualização administrativa e anonimização gravam eventos em `audit_logs` com `schema_version = 1`, `correlation_id` e metadados sanitizados sem PII.

A migration `0008_lgpd_lifecycle` introduz esse ciclo; a `0009_complete_rls_and_rate_limits`
complementa o isolamento e limita requisições sensíveis, incluindo abertura de solicitações,
exportação e anonimização. A anonimização invalida o download de exportações afetadas na
transação, mesmo se a remoção física do objeto falhar. Veja o [guia de storage privado](storage-privado.md)
e o [guia técnico da Fase 1](fase-1.md).

Na Fase 2, a exportação organizacional também inclui os snapshots de preços
do próprio tenant. Na anonimização da organização, os preços públicos do
fornecedor são removidos; snapshots próprios de compras são preservados quando
há retenção fiscal ativa. Consulte o [guia técnico da Fase 2](fase-2.md).
