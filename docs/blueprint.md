# Blueprint Completo: Plataforma B2B Multi-Segmento de Catálogo e Cotações

Planejamento consolidado de **Produto** e **Arquitetura**, aprovado pelo Israel em 15/12/2026. As decisões tomadas na aprovação estão logo abaixo e prevalecem sobre o texto original quando houver diferença.

Este documento registra o plano original do MVP. Para a arquitetura em operação e as entregas da Fase 1 do roadmap semanal pós-MVP (uma numeração independente), consulte o [guia técnico da Fase 1](fase-1.md). O worker entregue, por exemplo, usa o outbox no PostgreSQL e um endpoint agendado, não `pg-boss`.

---

## 0. Decisões da aprovação

- **Nome:** SupplyHub (Universal Supply Marketplace). Ainda pode mudar; o nome não aparece no schema.
- **Multi-segmento desde o início:** o sistema não é exclusivo da área veterinária; atende produtos comuns a fornecedores de qualquer área. O primeiro caso real (clínica, hospital e hotel pet) entra como um segmento regulado entre outros.
- **Fluxo central:** fornecedor se cadastra e expõe produtos → comprador busca e pede cotação → vê quais empresas atendem → envia para fornecedores escolhidos ou para todos → fornecedor responde com frete, descontos por quantidade e formas de pagamento para empresas.
- **Notificações na Fase 1:** e-mail + **link fácil para WhatsApp** (click-to-chat `wa.me` com mensagem e link mágico prontos). Hoje compradores pedem cotação por e-mail ou WhatsApp e fornecedores respondem por e-mail, telefone ou WhatsApp; a plataforma mantém esses canais como aviso e traz a resposta para o formulário. A WhatsApp Cloud API oficial fica para depois da Fase 1.
- **Venda restrita:** campos já modelados no banco na Fase 1 (`categories.restriction_level`, `canonical_products.restricted`, `required_buyer_doc_types` e `organization_documents`), com selo "Venda restrita" na interface. Upload e verificação documental ficam na Fase 2. Quais itens exigem quais documentos ainda não está confirmado e é configurado por categoria/produto.
- **Infra recomendada:** PostgreSQL 16 (Docker localmente; Supabase ou Neon em produção), deploy do Next.js na Vercel, e-mail via Resend. Decisão delegada ("pode seguir o que achar recomendado").

---

## 1. Visão e Posicionamento

Plataforma web B2B **multi-segmento** onde fornecedores de qualquer área cadastram e expõem seus produtos, e compradores PJ buscam produtos, visualizam quais fornecedores atendem sua região, escolhem enviar a cotação para fornecedores específicos ou para todos os elegíveis, comparam propostas estruturadas (preço unitário normalizado, descontos por quantidade, frete, prazo e condições de pagamento B2B) e fecham pedidos com suporte nativo a divisão (split) entre fornecedores.

Segmentos com venda restrita (como medicamentos veterinários, cirúrgicos ou hospitalares) são atendidos por regras documentais opcionais por categoria/produto, sem adicionar fricção aos segmentos comuns.

---

## 2. Perfis e Jornada Ponta a Ponta

### Perfis

- **Comprador (PJ):** busca produtos, monta cesta, dispara cotações (direcionadas ou para todos os elegíveis), compara propostas e fecha pedidos.
- **Fornecedor (PJ):** cadastra catálogo (manual ou CSV), configura cobertura geográfica e condições comerciais, responde cotações (painel ou link mágico no celular) e acompanha pedidos.
- **Híbrido (PJ):** a mesma organização pode atuar como compradora e fornecedora (`is_buyer` e `is_supplier`).
- **Admin (Plataforma):** modera empresas, gerencia árvore de categorias multi-segmento, define regras opcionais de restrição documental e gerencia planos.

### Fluxo Completo

1. **Onboarding PJ:** cadastro por CNPJ, razão social, endereço/CEP e papel (Comprador, Fornecedor ou ambos). Fornecedor informa áreas atendidas (Brasil, UFs, cidades ou faixas de CEP) e condições comerciais padrão.
2. **Exposição de Catálogo:** fornecedor cadastra produtos (manual ou CSV) com categoria, marca, unidade/embalagem, fator de conversão (ex.: `cx c/ 100 un`), SKU/EAN opcional, faixas opcionais de desconto por volume e modo de preço: **`Preço de referência`** ou **`Sob cotação`** (evita barreira de quem não quer expor tabela aberta).
3. **Busca e Cesta do Comprador:** comprador pesquisa produtos (com tolerância a erros de digitação, filtros por categoria/atributos e EAN), vê quais fornecedores atendem seu CEP/UF e monta a cesta com quantidades (aceitando também item livre fora do catálogo).
4. **Disparo da Cotação (RFQ):** comprador escolhe **selecionar fornecedores específicos** ou **enviar para todos os elegíveis** (com teto anti-spam configurável, ex.: até 15 fornecedores), define prazo limite e CEP de entrega.
5. **Resposta Configurável do Fornecedor:** fornecedor recebe notificação (e-mail / WhatsApp com link mágico assinado sem login obrigatório) e preenche:
   - Por item: disponibilidade (`Disponível`, `Equivalente` com marca/embalagem, ou `Indisponível`), preço unitário/embalagem e faixas de desconto por quantidade (ex.: 1–9, 10–49, 50+).
   - Global da proposta: frete (`CIF`/grátis acima de R$ X, valor fixo ou `FOB`/a combinar), prazo de entrega, pedido mínimo, validade da proposta e múltiplas condições de pagamento B2B (PIX com desconto, boleto à vista, boleto faturado 14/28/30/60d, parcelamento B2B, com flag de análise de crédito).
6. **Comparativo e Fechamento (com Split):** comprador alterna entre **"Menor total em 1 fornecedor"** e **"Melhor combinação por item (split)"**, com preço unitário normalizado na unidade base, impacto de frete e validação automática de pedido mínimo por fornecedor. O fechamento gera 1 Pedido (`PurchaseOrder`) imutável por fornecedor vencedor.
7. **Pós-fechamento e Recorrência:** fornecedor confirma o pedido, atualiza status (`Confirmado`, `Faturado/NF`, `Enviado`, `Entregue`) e anexa NF/boleto; comprador acompanha e pode **recotar em 1 clique** em compras futuras.

### 14 Telas Essenciais do MVP

- **Auth e Empresa:** (1) Cadastro/Login PJ, (2) Perfil da Empresa (endereços, cobertura geográfica e documentos de habilitação).
- **Comprador:** (3) Busca e Vitrine de Produtos/Fornecedores, (4) Cesta de Cotação e Seleção de Fornecedores, (5) Minhas Cotações, (6) Comparativo de Propostas e Fechamento (com split), (7) Meus Pedidos (lista, detalhe, status e anexos), (8) Histórico para Recotar em 1 clique.
- **Fornecedor:** (9) Gestão de Catálogo + Importação CSV, (10) Caixa de Cotações Recebidas, (11) Formulário Responsivo de Resposta de Cotação (também acessível via link mágico), (12) Pedidos Recebidos (status e anexo de NF).
- **Admin:** (13) Moderação de Empresas, Categorias e Regras de Restrição, (14) Monitor Operacional e Planos.

---

## 3. Regras de Negócio Críticas

- **Sigilo absoluto entre fornecedores:** nenhum fornecedor vê quem mais recebeu a cotação nem propostas/preços de concorrentes.
- **Unidade padronizada e conversão:** todo item normaliza embalagem para unidade base (`UN`, `ML`, `G`, `KG`, `M`) para evitar comparar caixa com unidade.
- **Restrição documental opt-in:** categorias comuns usam restrição `none` (zero fricção). Categorias ou produtos regulados (ex.: medicamentos cirúrgicos/controlados) exibem selo `Venda restrita` e exigem documentos configuráveis (`CRMV`, `ANVISA_AFE`, `MAPA`, `ALVARA`, etc.) válidos no perfil do comprador antes do fechamento, mantendo a responsabilidade legal final com o fornecedor emissor da NF.
- **Pagamento fora da plataforma no MVP:** B2B compra majoritariamente no boleto faturado direto com crédito próprio da distribuidora; a plataforma fecha o pedido com snapshot imutável dos termos e a distribuidora fatura a NF-e diretamente para o comprador.

---

## 4. Arquitetura e Modelagem de Dados (PostgreSQL)

### Arquitetura e Stack

- **Formato:** monólito modular web-first (1 repositório, 1 deploy, 1 banco), organizado em 8 domínios: `auth-orgs`, `catalog`, `matching`, `rfq`, `quotes`, `orders`, `notifications` e `compliance`.
- **Stack:** Next.js (App Router, TypeScript) + Tailwind / shadcn-ui + Drizzle ORM + PostgreSQL (Supabase ou Neon) + Storage S3-compatível (Supabase Storage ou Cloudflare R2) para documentos e PDFs.
- **Busca multi-segmento (sem custo extra de infra):** PostgreSQL nativo com `unaccent` + `pg_trgm` (tolerância a digitação) + `tsvector` em português (GIN) + B-tree em `gtin_ean` + GIN em `attributes` JSONB para filtros por segmento.
- **Assíncrono e notificações:** tabela `outbox_events` + worker leve (`pg-boss`) disparando E-mail (Resend) com link fácil para WhatsApp (`wa.me`) na Fase 1, WhatsApp Cloud API oficial (Meta) depois, + notificação in-app.
- **Segurança multi-tenant:** `organization_id` obrigatório + **Row Level Security (RLS)** no Postgres. Links mágicos com token opaco de 256 bits armazenado apenas como hash SHA-256, escopo restrito àquela cotação, expiração automática, revogação ao fechar a RFQ, rate-limit e `audit_logs`.

### Entidades Principais

- **Organizações:** `organizations` (`is_buyer`, `is_supplier`, CNPJ, CEP/UF), `users`, `memberships` (RBAC), `organization_documents` e `supplier_coverage_areas` (`BRASIL` | `STATE` | `CITY` | `CEP_RANGE`).
- **Catálogo:** `categories` (árvore + `attribute_schema` JSONB + `required_buyer_doc_types`), `canonical_products` (`gtin_ean`, `ncm`, `base_unit`, `attributes`, `restricted`), `product_aliases`, `supplier_offers` (`PUBLIC_PRICE` | `ON_QUOTE`, `pack_unit`, `pack_quantity`) e `supplier_offer_price_tiers`.
- **Cotações e Propostas:** `rfqs` (`TARGETED` | `BROADCAST`), `rfq_items`, `rfq_invites` (com `magic_token_hash`), `quotes` (`freight_type`, `min_order_cents`, `delivery_days`, `valid_until`), `quote_items` (`AVAILABLE` | `EQUIVALENT` | `UNAVAILABLE`, `normalized_unit_price_cents`), `quote_item_discount_tiers` e `quote_payment_terms` (`BOLETO_FATURADO`, `PIX`, `CARTAO_B2B`, `TRANSFERENCIA`, `due_days`).
- **Pedidos:** `purchase_orders` + `purchase_order_items` (snapshots imutáveis; 1 RFQ gera 1 ou N pedidos em caso de split).

---

## 5. Plano de Entregas por Fase (em PRs)

### Fase 1 — MVP Utilizável de Ponta a Ponta (11 PRs)

1. Fundação do projeto (Next.js, TypeScript, Drizzle, Postgres, CI, lint, testes e seed multi-segmento).
2. `auth-orgs`: autenticação, cadastro PJ (comprador/fornecedor/híbrido), RBAC e políticas RLS.
3. `catalog` (base): árvore de categorias com `attribute_schema` JSONB, campos opcionais de restrição e áreas de cobertura.
4. `catalog` (produtos e ofertas): CRUD de catálogo canônico, ofertas (`PUBLIC_PRICE` / `ON_QUOTE`, embalagem/conversão) e importação CSV.
5. `catalog` (busca): busca full-text + trigram + filtros por categoria, atributos e EAN/GTIN.
6. `rfq` + `matching`: cesta de cotação, cálculo de fornecedores elegíveis e disparo direcionado ou broadcast.
7. `notifications`: outbox, templates de e-mail (Resend), link fácil para WhatsApp e links mágicos seguros.
8. `quotes`: formulário responsivo de resposta completa do fornecedor (preço, equivalente, faixas de volume, frete, prazo, pedido mínimo e condições B2B).
9. `rfq` (comparador): matriz comparativa com preço unitário normalizado, frete, faixas, pagamento e alerta de pedido mínimo.
10. `orders`: fechamento de pedido com split por fornecedor, snapshots imutáveis, resumo em PDF e acompanhamento de status.
11. QA e endurecimento: testes automatizados de isolamento RLS, tokens mágicos, cálculo de faixas/split e fluxo E2E validado em 2 segmentos (1 comum e 1 regulado).

### Fase 2 — Retenção, Operação e Segmentos Regulados (6 PRs)

1. `compliance`: upload, validade e verificação de documentos de habilitação para itens restritos.
2. Montagem de cesta via upload de XML de NF-e e recotação em 1 clique.
3. Histórico de preço pago por item/fornecedor e indicador de economia por cotação.
4. Tracking completo de pedido (com anexo de XML da NF-e) e perguntas dentro da cotação.
5. Sugestão automática de melhor split respeitando frete e pedido mínimo por fornecedor.
6. Painel de SLA (taxa e tempo de resposta) e inteligência anônima de preço para planos pagos.

### Fase 3 — Monetização e Escala (5 PRs)

1. Planos pagos para fornecedores (assinatura recorrente, cotações ilimitadas, selo verificado e prioridade no ranking de elegíveis).
2. Apuração mensal de comissão opcional sobre pedidos faturados com extrato.
3. Atualização recorrente de catálogo por template/webhook ou conectores ERP.
4. Enriquecimento assistido do catálogo canônico a partir do histórico de cotações.
5. Observabilidade, métricas de funil e camada plugável de busca externa caso necessário.

---

## 6. Monetização Multi-Segmento

- **Comprador:** sempre grátis para maximizar demanda e recorrência.
- **Fornecedor (Freemium + Assinatura SaaS):** plano gratuito com limite mensal de respostas (ex.: 5 a 10 cotações/mês); planos pagos por porte/região com cotações ilimitadas, prioridade na fila de elegíveis, selo verificado e inteligência anônima de preço ("sua proposta ficou X% acima da vencedora").
- **Comissão opcional (Fase 3):** taxa baixa (1% a 2,5%) apenas quando houver volume auditável ou fluxo financeiro integrado.
