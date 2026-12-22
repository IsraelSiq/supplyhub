# Fase 2 pós-MVP — Guia técnico

As três ondas de código da [Fase 2 do roadmap semanal](../README.md#fase-2-semana-2--núcleo-operacional-b2b-todos-os-p1-restantes) foram integradas à `main` nos PRs #103 a #114, validados pelo QA. O [PR #116](https://github.com/IsraelSiq/supplyhub/pull/116) acrescentou os ajustes da auditoria final. Esta fase amplia a [fundação da Fase 1](fase-1.md); sua numeração é independente da do [blueprint original](blueprint.md).

## Migrations

Antes de iniciar a versão, aplique `npm run db:migrate` no PostgreSQL 16. Em um banco novo, o Drizzle aplica a sequência completa desde `0000`; em um banco existente, aplica as migrations pendentes. A tabela agrupa as entregas por onda; a ordem de aplicação é a do [journal do Drizzle](../drizzle/meta/_journal.json), não a numeração dos arquivos.

| Onda | Migration                                                                                     | Entrega                                                                                                         |
| ---- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 1    | [`0010_catalog_validation_availability`](../drizzle/0010_catalog_validation_availability.sql) | Validação de atributos e disponibilidade de ofertas (#106).                                                     |
| 1    | [`0011_product_media`](../drizzle/0011_product_media.sql)                                     | Mídia de produto e moderação (#107).                                                                            |
| 1    | [`0012_supplier_compliance_docs`](../drizzle/0012_supplier_compliance_docs.sql)               | Documentação de fornecedores, versões e revisão (#103).                                                         |
| 1    | [`0013_supplier_public_profile`](../drizzle/0013_supplier_public_profile.sql)                 | Perfil público e vitrine de fornecedores (#109).                                                                |
| 1    | [`0014_rfq_negotiation_attachments`](../drizzle/0014_rfq_negotiation_attachments.sql)         | Negociação de RFQ, versões e anexos (#104).                                                                     |
| 1    | [`0015_purchase_requisitions`](../drizzle/0015_purchase_requisitions.sql)                     | Requisições internas e aprovações (#105, com follow-up #108).                                                   |
| 2    | [`0016_order_lifecycle_receipts`](../drizzle/0016_order_lifecycle_receipts.sql)               | Ciclo de pedidos, anexos, recebimentos e divergências (#112).                                                   |
| 2    | [`0017_async_ingestion_xlsx`](../drizzle/0017_async_ingestion_xlsx.sql)                       | Jobs de ingestão e mapeamentos de planilha (#113).                                                              |
| 2    | [`0018_price_history`](../drizzle/0018_price_history.sql)                                     | Snapshots de preços e políticas de acesso (#111).                                                               |
| 2    | [`0019_ai_governance`](../drizzle/0019_ai_governance.sql)                                     | Sugestões de IA com revisão e eventos imutáveis (#110).                                                         |
| 3    | [`0020_order_fiscal_reconciliation`](../drizzle/0020_order_fiscal_reconciliation.sql)         | Documentos e decisões de conciliação fiscal (#114).                                                             |
| —    | [`0021_fase2_audit_hardening`](../drizzle/0021_fase2_audit_hardening.sql)                     | Políticas de RLS para jobs de ingestão, solicitações LGPD, perfis de fornecedores e snapshots de preços (#116). |

## Onda 1 — Catálogo, fornecedores, negociação e requisições

- **Atributos e disponibilidade:** o servidor aplica o `attribute_schema` da categoria a atributos de produto, incluindo tipos e campos obrigatórios. Cada oferta tem seu próprio registro de disponibilidade e histórico. Uma atualização com mais de sete dias fica desatualizada; disponibilidade desconhecida ou desatualizada não equivale a estoque zero.
- **Mídia de produto:** arquivos usam o [storage privado](storage-privado.md) da migration `0005` e aceitam PDF, PNG, JPG/JPEG e WEBP, com limite padrão de 10 MiB. O domínio também admite URLs de hosts autorizados. Mídia tem proveniência, licença, ordem, texto alternativo e revisão administrativa; validação do formato não substitui inspeção antivírus.
- **Documentos de fornecedores:** a [revisão manual](supplier-compliance.md) registra a decisão sobre cada versão; substituições preservam o histórico. O worker de notificações programa alertas por versão em duas janelas, de 30 a 8 e de 7 a 0 dias restantes. Não há consulta a órgão regulador.
- **Perfil e vitrine B2B:** a empresa prepara e visualiza a prévia em `/fornecedores/vitrine`; somente o perfil publicado e aprovado fica acessível em `/vitrine/[slug]`. A vitrine não expõe documentos, dados privados ou RFQs privadas. Publicação e indexação são escolhas separadas: a prévia e a vitrine sem permissão de indexação usam `noindex`/`nofollow`. Atualização com versão desatualizada retorna `409`.
- **Negociação de RFQ:** cada convite tem [mensagens, contrapropostas e anexos privados](negociacao-rfq.md) visíveis apenas às partes autorizadas daquela negociação. As versões são imutáveis e a validade padrão é de 72 horas. Aceitar uma contraproposta não altera a proposta original nem fecha um pedido.
- **Requisições internas:** `OWNER` e `ADMIN` podem decidir sobre requisições submetidas. Quem participou da criação, edição ou submissão não pode aprovar a própria requisição se houver aprovador independente; somente `OWNER` pode usar a exceção quando não há outro aprovador independente. A conversão cria um rascunho de RFQ a partir da requisição aprovada; não cria um pedido diretamente. O follow-up #108 corrigiu o bloqueio da aprovação e preservou observações na recotação.

## Onda 2 — Pedidos, ingestão, preços e governança de IA

- **Pedidos:** o comprador e o fornecedor acompanham o ciclo de confirmação, faturamento, envio e entrega, conforme suas permissões. Transições posteriores não alteram o snapshot comercial. O fluxo inclui anexos privados, recebimentos parciais ou totais e registro/resolução de divergências.
  Somente `OWNER` e `ADMIN` da compradora podem resolver divergências. Ao marcar um pedido enviado ou parcialmente recebido como entregue, a compradora deve justificar a conclusão se houver divergências abertas ou saldo a receber após um recebimento parcial.
- **Ingestão de catálogo:** o fluxo lista as abas do XLSX e processa uma aba por vez (a primeira se nenhuma for selecionada). Permite salvar mapeamentos, simular antes de enfileirar, acompanhar o job e reprocessar erros elegíveis. Ao editar o mapeamento no painel, atualize a prévia antes de confirmar. Os limites do XLSX incluem 5 MiB de arquivo, 20 MiB descompactados, 20 abas, 5.000 linhas e 100 colunas na aba selecionada, e 4.000 caracteres por célula. O pipeline deduplica jobs e linhas, rejeita fórmulas suspeitas e guarda arquivos-fonte CSV/XLSX no storage privado com prazo de acesso de 30 dias. Linhas rejeitadas por fórmula exigem correção explícita para reprocessamento.
- **Histórico de preços:** o detalhe do produto distingue preços públicos e próprios em unidade normalizada. Propostas, RFQs ou pedidos privados de outros tenants não alimentam a visão do usuário. A exportação LGPD da organização inclui seus snapshots; na anonimização, os preços públicos do fornecedor são removidos e os snapshots de compras do próprio tenant são preservados quando há retenção fiscal ativa. Veja [prazos LGPD](lgpd.md#2-prazos-provisórios-configuráveis-por-ambiente).
- **Governança de IA:** a interface de provedores não depende de um modelo específico; o adaptador padrão retorna indisponibilidade, não uma sugestão simulada. Sugestões precisam de aprovação humana antes da aplicação. O guardrail rejeita com `422` alegações operacionais de estoque em texto livre. `ai_suggestion_events` mantém a trilha imutável de geração, revisão e aplicação.

## Onda 3 — Conciliação fiscal documental

No detalhe do pedido, a conciliação 3-way compara o **snapshot imutável do pedido**, as
**quantidades aceitas nos recebimentos** e os **dados do documento fiscal**. O relatório
confronta quantidades, preços unitários e totais, e sinaliza linhas sem correspondência.
As decisões são auditadas e não alteram os documentos de origem, o pedido nem os recebimentos.

- `POST /api/orders/:id/reconciliation` recebe o XML de NF-e (`application/xml` ou `text/xml`), com teto de **1 MiB** ou o limite do storage se for menor. O parser rejeita DTDs e XML malformado. XML não é aceito no upload genérico de anexos.
- A mesma rota aceita JSON para vincular um anexo fiscal já existente com campos informados manualmente. O download do XML continua restrito ao domínio, com autorização e storage privado.
- O XML e o registro manual aceitam até 990 linhas. No registro manual de NF-e, a chave de 44 dígitos pode conter espaços, removidos antes da validação. A mesma referência não pode ser cadastrada duas vezes no pedido, mesmo que uma entrada seja XML e a outra seja um anexo.
- **Limite funcional:** é uma conferência documental. Não consulta a SEFAZ, não valida juridicamente a NF-e e não apura nem compara ICMS isoladamente. A leitura do total `vNF` no XML não equivale a uma comparação de tributos.

## Ajustes da auditoria final

Além da migration `0021_fase2_audit_hardening`, o PR #116 alterou os seguintes fluxos:

- **Ofertas públicas:** `GET /api/offers` e `GET /api/offers/:id` só retornam, no fluxo público, ofertas ativas de organizações fornecedoras com status `ACTIVE`. A lista pública de fornecedores no primeiro endpoint também exclui empresas que não estão ativas. O catálogo próprio e a consulta administrativa mantêm suas permissões.
- **Prévia XLSX:** se a aba estiver vazia ou tiver apenas cabeçalho, a API retorna `422` (`EMPTY_SHEET`) com `sheetNames` e `selectedSheet`, e o painel permite escolher outra aba. O nome da aba é preservado exatamente como está na planilha, inclusive com espaços no início ou no fim, na prévia, no mapeamento salvo, no enfileiramento e no processamento.
- **Importação de catálogo:** um `product_id` com UUID de um produto canônico existente dispensa `product_name` e `gtin_ean` na identificação da linha. No relatório de validação ou importação CSV, preços normalizados abaixo de R$ 0,01 são exibidos com quatro casas decimais.

A migration altera quatro políticas de RLS do papel de tenant:

- **Jobs de ingestão (`UPDATE`):** se informados, o job pai (`parent_job_id`) e o mapeamento (`mapping_id`) devem pertencer à mesma organização fornecedora do job atualizado.
- **Solicitações LGPD (`SELECT`):** `OWNER` e `ADMIN` veem as solicitações da organização; os demais membros só veem suas próprias solicitações de escopo `USER`. O serviço aplica a mesma regra na listagem, inclusive após rebaixamento de papel. Veja [Ciclo LGPD](lgpd.md#4-garantias-de-isolamento-e-auditoria).
- **Perfis públicos (`INSERT`):** além da exigência de `OWNER` ou `ADMIN`, a organização precisa ser fornecedora (`is_supplier`), o que inclui empresas híbridas.
- **Snapshots de preços (`INSERT`):** um snapshot público deve referenciar uma oferta do mesmo fornecedor e produto. Para snapshots privados, o vínculo com a organização proprietária e com a proposta ou pedido continua obrigatório; o papel de tenant precisa ser `OWNER`, `ADMIN`, `BUYER_AGENT` ou `SALES_AGENT`, não `VIEWER`.

## Configuração e operação

A [configuração da Fase 1](fase-1.md#configuração-por-ambiente) continua válida para o banco,
storage privado, Resend, convites e proxy. Para os novos fluxos:

| Configuração                                                  | Uso                                                                                                                                                                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/ingestion/process`                                 | Agende separadamente de `POST /api/notifications/process`; usa `Authorization: Bearer <NOTIFICATIONS_PROCESS_SECRET>` e processa os jobs de catálogo. O worker de notificações continua necessário para os alertas documentais. |
| `RFQ_ATTACHMENT_CLAMAV=1`                                     | Usa `clamscan` para anexos da negociação. Sem inspeção limpa, o download não é liberado.                                                                                                                                        |
| `ORDER_ATTACHMENT_CLAMAV=1`                                   | Usa `clamscan` em anexos de pedido e no XML de NF-e. Sem a variável, anexos de pedido ficam em quarentena; o XML de NF-e ainda passa pela validação do parser, não por inspeção antivírus.                                      |
| `PRODUCT_MEDIA_ALLOWED_HOSTS`, `PRODUCT_MEDIA_RETENTION_DAYS` | Lista de hosts para mídia por URL e prazo de retenção de arquivos de mídia (padrão: 1.825 dias).                                                                                                                                |
| `LGPD_PRICE_HISTORY_RETENTION_DAYS`                           | Prazo provisório de histórico de preços (padrão: 365 dias; faixa de 30 a 1.825).                                                                                                                                                |
| `AI_SUGGESTION_RETENTION_DAYS`                                | Prazo de retenção de sugestões (padrão: 90 dias; faixa de 7 a 365).                                                                                                                                                             |

## Validação em produção

Os PRs foram validados pelo QA, mas **ainda não houve validação em produção real** de:

- **S3 compatível real:** gravar e baixar objetos dos fluxos privados com um bucket e credenciais do ambiente, verificando que o bucket permanece privado.
- **Resend real:** confirmar entrega de e-mail (incluindo alertas de validade de documentos) com remetente verificado. O compartilhamento de convite no WhatsApp continua manual, conforme o [checkpoint da Fase 1](fase-1.md).
- **ClamAV real:** instalar `clamscan` com assinaturas atualizadas no runtime e verificar o fluxo de inspeção, quarentena e download de anexos de RFQ e pedidos, incluindo XML de NF-e com o scanner habilitado.
- **HTTPS e dispositivos físicos:** validar os fluxos de navegador pelo proxy do ambiente de produção em HTTPS e em celulares físicos. Os checks automatizados não substituem essas verificações.
