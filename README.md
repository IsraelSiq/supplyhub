# SupplyHub

**Universal Supply Marketplace**: plataforma B2B multi-segmento de catálogo e cotações.
Fornecedores de qualquer área cadastram e expõem seus produtos; empresas compradoras buscam,
enviam a cotação para fornecedores escolhidos (ou para todos os elegíveis) e comparam propostas
com frete, descontos por quantidade, prazo e condições de pagamento B2B.

O blueprint aprovado (produto, arquitetura e plano de entregas) está em [`docs/blueprint.md`](docs/blueprint.md).
Para operar a plataforma após o MVP, consulte o [guia técnico da Fase 1](docs/fase-1.md), o [guia de storage privado](docs/storage-privado.md) e o [ciclo LGPD](docs/lgpd.md).
As entregas operacionais posteriores estão no [guia técnico da Fase 2](docs/fase-2.md).

**App publicado:** [SupplyHub no Devin Apps](https://supplyhub--mptm7no1.preview.devinapps.com) (ambiente de preview).

## MVP da Fase 1 — entregue na `main`

O MVP definido no blueprint foi concluído no [PR #7](https://github.com/IsraelSiq/supplyhub/pull/7).
O fluxo já vai do cadastro PJ ao pedido de compra, com pagamento fora da plataforma.

| Área                     | O que foi entregue                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fundação                 | Navegação responsiva, schema e migrations do PostgreSQL, seed de demonstração e CI ([PR #1](https://github.com/IsraelSiq/supplyhub/pull/1)).                                                                                                                                                                                                                                                                            |
| Empresas e administração | Cadastro PJ de compradores, fornecedores e empresas híbridas, login e perfil da empresa, controle de acesso por papel (RBAC) e políticas de isolamento no banco (RLS). O admin modera empresas e gerencia categorias, atributos e restrições ([PR #3](https://github.com/IsraelSiq/supplyhub/pull/3), [PR #6](https://github.com/IsraelSiq/supplyhub/pull/6) e [PR #7](https://github.com/IsraelSiq/supplyhub/pull/7)). |
| Catálogo e busca         | Catálogo canônico multi-segmento, categorias e atributos, ofertas com preço público ou sob cotação, faixas por quantidade, embalagem e conversão de unidade, cobertura de entrega e importação CSV com simulação. A busca tolera acentos e erros de digitação e aceita apelidos e EAN/GTIN ([PR #4](https://github.com/IsraelSiq/supplyhub/pull/4) e [PR #9](https://github.com/IsraelSiq/supplyhub/pull/9)).           |
| Cotações e notificações  | Cesta de cotação (RFQ) com seleção de fornecedores elegíveis ou envio a todos os elegíveis. Convites por e-mail via Resend (quando configurado), link de WhatsApp com mensagem pronta (sem envio automático) e resposta pelo link de convite, sem login ([PR #2](https://github.com/IsraelSiq/supplyhub/pull/2) e [PR #5](https://github.com/IsraelSiq/supplyhub/pull/5)).                                              |
| Propostas e pedidos      | Propostas com equivalentes, faixas por volume, frete, prazo, pedido mínimo e condições de pagamento. Comparador com preços normalizados e opção de fechar com um fornecedor ou dividir por item (split). Pedidos registram os termos acordados, permitem acompanhar o status, imprimir/salvar em PDF e recotar ([PR #5](https://github.com/IsraelSiq/supplyhub/pull/5)).                                                |

### QA e melhorias após o MVP

Além do QA de integração com dois segmentos e quatro contas de demonstração do [PR #7](https://github.com/IsraelSiq/supplyhub/pull/7),
o histórico registra cinco rodadas de validação manual com os fluxos de usuário:

1. [PR #8](https://github.com/IsraelSiq/supplyhub/pull/8): validou cadastro, sessão e moderação; corrigiu a validação das chaves de atributos no admin e a sobreposição que escondia a opção **Sair** no menu da conta.
2. [PR #9](https://github.com/IsraelSiq/supplyhub/pull/9): validou o fluxo do comprador até o pedido e passou a usar na cesta de cotação a mesma busca tolerante do catálogo.
3. [PR #10](https://github.com/IsraelSiq/supplyhub/pull/10): revisou navegação e layout em telas pequenas e desktop, textos em português e estados de carregamento, erro e busca sem resultados.
4. [PR #11](https://github.com/IsraelSiq/supplyhub/pull/11): validou o fluxo do fornecedor e corrigiu a cobertura por cidade, a desativação e reativação de ofertas e inconsistências na simulação e na importação CSV.
5. [PR #13](https://github.com/IsraelSiq/supplyhub/pull/13): validou o caminho da busca até o envio de uma cotação. Os cards clicáveis em `/buscar` abrem `/produtos/[id]`, com descrição, especificações, restrições e ofertas ativas. Para compradores com permissão, o botão **Solicitar cotação** no card ou no detalhe abre `/cotacoes/nova` com o produto e os dados de entrega disponíveis preenchidos e, quando indicado e elegível, o fornecedor pré-selecionado.

O [PR #12](https://github.com/IsraelSiq/supplyhub/pull/12) corrigiu o erro de origem que impedia o login atrás de proxies que reescrevem o host, mantendo a validação da origem.
Na `main`, o [PR #14](https://github.com/IsraelSiq/supplyhub/pull/14) também impede o envio de propostas antes da hidratação, reutiliza o pool de conexões do PostgreSQL, prioriza a UF do CEP quando há conflito e carrega os segmentos da home e de `/segmentos` a partir do banco.

**Testes automatizados na `main`:** 196 testes passaram em 36 arquivos com PostgreSQL 16 no commit `d6d1ed0`.

## Stack

- Next.js 15 (App Router, TypeScript) + Tailwind CSS 4 + shadcn/ui
- Drizzle ORM + PostgreSQL 16
- Vitest + Testing Library, ESLint, Prettier
- GitHub Actions (lint, formatação, typecheck, testes, checagem de migrations, migrate + seed e build)

## Rodando localmente

Requisitos: Node.js 22.22+ (exigido por Vitest e jsdom) e Docker.

```bash
cp .env.example .env
npm install
npm run db:up        # Postgres 16 via docker compose
npm run db:migrate   # aplica as migrations de drizzle/ até 0021
npm run db:seed      # catálogo, contas e cotação de demonstração
npm run dev          # http://localhost:3000
```

`GET /api/health` mostra se o app está conectado ao banco.
O setup local básico usa `DATABASE_URL` e `NEXT_PUBLIC_APP_URL` de `.env.example`;
para enviar cotações configure `NOTIFICATIONS_MAGIC_SECRET`; para processar
os convites no worker, configure também `NOTIFICATIONS_PROCESS_SECRET`.
Consulte a [referência de ambiente](docs/fase-1.md#configuração-por-ambiente)
para Resend, storage S3 compatível, proxy e prazos de auditoria/LGPD.

### Dados de demonstração

Use o seed somente em um banco descartável de demonstração ou de teste: as
credenciais abaixo são públicas. O seed pode ser executado novamente sem limpar o
banco, duplicar os dados demo ou redefinir senhas já gravadas.

| Papel                             | Login                             |
| --------------------------------- | --------------------------------- |
| Comprador PJ — Pet Bem Estar      | `carla@petbemestar.example`       |
| Fornecedor 1 — VetSul             | `ana@vetsul.example`              |
| Fornecedor 2 — Brasil Suprimentos | `bruno@brasilsuprimentos.example` |
| Admin da plataforma               | `admin@supplyhub.example`         |

Senha inicial das quatro contas: `SupplyHubDemo2026!`.

- Em `/buscar`, explore os segmentos `saude-animal` e `escritorio-limpeza`.
- Entre como compradora e abra **Cotação demo — materiais para a clínica** em
  `/cotacoes`. Os fornecedores veem o convite em `/fornecedores/cotacoes`.
- Na primeira execução, o seed imprime um link `/responder/<token>` por
  fornecedor. Abra o link sem login para testar a resposta por convite. Os
  links expiram em até 30 dias e não são impressos novamente nem renovados
  pelo seed. Fora desse cenário, envie uma nova cotação e use seu link de convite.
- Entre como admin e abra `/admin/empresas` para revisar as empresas.

Para enviar novas cotações, exporte uma chave de convites antes de subir o app:
`export NOTIFICATIONS_MAGIC_SECRET="$(openssl rand -hex 32)"`. Em produção,
configure também `NEXT_PUBLIC_APP_URL` e `AUTH_ORIGIN` com a origem HTTPS
pública exata. Mantenha a chave de convites estável enquanto houver convites
pendentes. As sessões usam tokens opacos armazenados no Postgres e não
precisam de um segredo de sessão separado.

### Importação de catálogo por CSV

Em `/fornecedores/catalogo`, baixe o modelo na aba **Importar CSV** e use
**Validar CSV (simulação)** para conferir as linhas antes de gravá-las. Ao
atualizar uma oferta com preço público, omita a coluna `tiers` ou a célula da
linha para manter as faixas atuais. Para removê-las, inclua a célula vazia
(mantenha o delimitador se for a última coluna).

Para identificar um produto canônico existente, informe seu UUID em
`product_id`; nesse caso, `product_name` e `gtin_ean` podem ficar vazios.
O relatório de validação ou importação exibe preços normalizados abaixo de
R$ 0,01 com quatro casas decimais (por exemplo, R$ 0,0040).

### Exportação de catálogo por CSV

Em `/fornecedores/catalogo`, o botão **Exportar CSV** baixa somente as ofertas
da empresa fornecedora autenticada, em UTF-8 com BOM e linhas CRLF. O arquivo
usa vírgula como delimitador e é compatível com a importação. Colunas:
`sku`, `product_id`, `product_name`, `brand`, `segment_slug`, `category_slug`,
`gtin_ean`, `ncm`, `base_unit`, `pack_unit`, `pack_quantity`, `price_mode`,
`reference_price`, `min_order_quantity`, `tiers`, `restricted` e `is_active`.
`product_id` permite reimportar a oferta no produto canônico correto mesmo
quando há produtos homônimos; `is_active` preserva ofertas inativas na
reimportação. Preços são exportados em reais com ponto decimal (por exemplo,
`52.90`) e faixas no formato `1-9:52.90|10+:45.00`; `reference_price` e
`tiers` ficam vazios em ofertas `ON_QUOTE`. Textos que começam com `=`, `+`,
`-`, `@`, tabulação ou retorno de carro recebem um apóstrofo inicial para que
planilhas não os executem como fórmula.

O endpoint `GET /api/offers/export` aceita os filtros opcionais `productId`,
`priceMode=PUBLIC_PRICE|ON_QUOTE` e `activeOnly=true`. Por padrão exporta
ofertas ativas e inativas do próprio tenant. Cada exportação é limitada a
10.000 ofertas; acima disso, use os filtros para exportar em partes. O acesso
exige uma conta na empresa fornecedora e um `supplierOrganizationId` diferente
da empresa da sessão é recusado.

## Scripts

| Script                                         | O que faz                                                         |
| ---------------------------------------------- | ----------------------------------------------------------------- |
| `npm run dev` / `build` / `start`              | Next.js                                                           |
| `npm run lint` / `typecheck` / `test`          | ESLint, `tsc --noEmit`, Vitest                                    |
| `npm run format` / `format:check`              | Prettier                                                          |
| `npm run db:generate`                          | Gera uma migration a partir de `src/db/schema`                    |
| `npm run db:migrate` / `db:seed` / `db:studio` | Aplica migrations, popula dados de exemplo, abre o Drizzle Studio |

## Estrutura

```
src/
  app/            rotas (App Router): home, /buscar, /produtos/[id], /segmentos, /cotacoes, /pedidos, /fornecedores, /admin, /api/health
  components/     componentes de UI (shadcn/ui em components/ui)
  db/
    schema/       schema Drizzle por domínio (auth-orgs, compliance, catalog, rfq, quotes, orders, platform)
    seed-data.ts  dados de exemplo multi-segmento
  modules/        lógica de domínio do monólito modular (8 domínios)
scripts/seed.ts   popula o banco
drizzle/          migrations SQL geradas
docs/blueprint.md blueprint aprovado
```

Cada domínio do blueprint (`auth-orgs`, `catalog`, `matching`, `rfq`, `quotes`, `orders`,
`notifications`, `compliance`) tem sua pasta em `src/modules/`. Regras de negócio puras ficam
lá com testes ao lado (`*.test.ts`); as rotas em `src/app` apenas orquestram.

## Convenções

- Valores monetários em centavos (`*_cents`, inteiros); quantidades e embalagens em `numeric`.
- Todo item normaliza para uma unidade base (`UN`, `ML`, `G`, `KG`, `M`).
- O catálogo canônico é compartilhado; no papel de tenant, fornecedores autorizados podem inserir produtos, mas não editar ou excluir os existentes. As ofertas e suas faixas ficam isoladas na área do fornecedor; busca e catálogo público continuam exibindo as ofertas ativas.
- Alterou `src/db/schema`? Rode `npm run db:generate` e commite a migration; o CI falha se faltar.
- Venda restrita: `categories.restriction_level` + `canonical_products.restricted` e
  `required_buyer_doc_types`. O MVP exibe o selo; a verificação documental está prevista na Fase 2 do blueprint.

O plano semanal abaixo é o roadmap pós-MVP; a numeração de suas fases é independente da do blueprint.

## Plano de Fases por Cota Semanal — SupplyHub

Mapeamento original de **77 issues** em `IsraelSiq/supplyhub` (**65 issues executáveis** + **12 Epics guarda-chuva** `#15` a `#26`), distribuídas em **4 fases semanais** calibradas para a cota semanal do plano **Max** (estimativa de 15 a 25 issues por semana, agrupando ajustes pequenos em lotes por PR).

---

### Fase 1 (Semana 1) — Segurança, fundação de plataforma e ganhos rápidos de UX

**Status:** código concluído e integrado à `main` nos PRs #93 a #100, aprovados pelo QA. A Onda 4 ainda aguarda validação manual externa.

#### Onda 1 — Storage, catálogo, sessão, auditoria e interface

- [PR #93](https://github.com/IsraelSiq/supplyhub/pull/93) (`#74`): storage privado S3 compatível, com autorização por organização e entidade, quarentena e retenção.
- [PR #94](https://github.com/IsraelSiq/supplyhub/pull/94) (`#90`, `#85`, `#89`, `#82`): atalhos da busca conforme permissões; filtros e página preservados no retorno do produto à busca; opção **Entrar para cotar** e cadastro no produto para visitantes, com retorno ao detalhe; faixa de preço mínimo/máximo com opção de incluir ofertas sob cotação.
- [PR #95](https://github.com/IsraelSiq/supplyhub/pull/95) (`#80`): [exportação CSV](#exportação-de-catálogo-por-csv) das ofertas do fornecedor, compatível com a reimportação.
- [PR #96](https://github.com/IsraelSiq/supplyhub/pull/96) (`#86`, `#71`): revogação de sessões na suspensão da empresa e auditoria versionada com correlação e sanitização de metadados.
- [PR #97](https://github.com/IsraelSiq/supplyhub/pull/97) (`#91`, `#88`, `#81`, `#83`): atalho **Pedidos** para compradoras, botão **Sair** fora do menu da conta, correção do aviso de hidratação e erro de atributo inválido no admin.

#### Onda 2 — Notificações e LGPD

- [PR #98](https://github.com/IsraelSiq/supplyhub/pull/98) (`#73` e parte de código de `#84`): worker de outbox com retentativas, observabilidade estruturada, sanitização de dados pessoais, fila de falhas (dead-letter) e indicação de falha no envio da cotação.
- [PR #99](https://github.com/IsraelSiq/supplyhub/pull/99) (`#68`): ciclo LGPD de solicitações, exportação em storage privado e anonimização com preservação de pedidos e snapshots fiscais.

#### Onda 3 — Isolamento e limites de requisições

- [PR #100](https://github.com/IsraelSiq/supplyhub/pull/100) (`#70`): matriz de RLS para todas as tabelas da aplicação e limites de taxa compartilhados via PostgreSQL para 23 combinações de método e rota sensíveis.

#### Onda 4 — Checkpoint manual pendente (fora do código)

- [#84](https://github.com/IsraelSiq/supplyhub/issues/84): validar a entrega real do e-mail e do convite compartilhado manualmente por WhatsApp. A integração de código já foi entregue no PR #98; o app não envia mensagens de WhatsApp automaticamente.
- [#87](https://github.com/IsraelSiq/supplyhub/issues/87): validar o SupplyHub em HTTPS de produção e em celulares físicos.

---

### Fase 2 (Semana 2) — Núcleo operacional B2B (todos os P1 restantes)

**Status:** as três ondas de código e os ajustes da auditoria final foram integrados à `main`, com migrations `0010` a `0021`. Este status não implica validação em produção real.

#### Onda 1 — Catálogo, fornecedores, negociação e requisições

- [PR #106](https://github.com/IsraelSiq/supplyhub/pull/106) (`#28`, `#57`; `0010`): validação de atributos no servidor por categoria e histórico de disponibilidade por oferta, com janela de frescor de sete dias.
- [PR #107](https://github.com/IsraelSiq/supplyhub/pull/107) (`#32`; `0011`): mídia privada de produto com proveniência, licença, ordenação, texto alternativo e moderação.
- [PR #103](https://github.com/IsraelSiq/supplyhub/pull/103) (`#50`; `0012`): documentação de fornecedores com validade, revisão manual, histórico de substituição e alertas em duas janelas (30 e sete dias).
- [PR #109](https://github.com/IsraelSiq/supplyhub/pull/109) (`#46`; `0013`): perfil e vitrine B2B com publicação e indexação opt-in, prévia, proteção de dados privados e resposta `409` em conflito de versão.
- [PR #104](https://github.com/IsraelSiq/supplyhub/pull/104) (`#41`, `#40`; `0014`): negociação privada por convite, com mensagens, contrapropostas versionadas e anexos privados.
- [PR #105](https://github.com/IsraelSiq/supplyhub/pull/105) e [PR #108](https://github.com/IsraelSiq/supplyhub/pull/108) (`#48`, `#49`; `0015`): requisições internas com aprovação por papel, segregação de funções e conversão para rascunho de RFQ. O pedido segue o fluxo normal de fechamento da cotação.

#### Onda 2 — Pedidos, ingestão, preços e governança de IA

- [PR #112](https://github.com/IsraelSiq/supplyhub/pull/112) (`#53`, `#51`; `0016`): ciclo de vida de pedidos com anexos privados, snapshot imutável, recebimentos totais ou parciais e registro de divergências.
- [PR #113](https://github.com/IsraelSiq/supplyhub/pull/113) (`#38`, `#36`; `0017`): ingestão assíncrona de catálogo com XLSX multi-aba, mapeamento, prévia, limites, deduplicação e reprocessamento.
- [PR #111](https://github.com/IsraelSiq/supplyhub/pull/111) (`#60`; `0018`): histórico de preços públicos e próprios por produto, em unidade normalizada, com isolamento por organização e integração ao ciclo LGPD.
- [PR #110](https://github.com/IsraelSiq/supplyhub/pull/110) (`#45`; `0019`): governança de sugestões de IA agnóstica de provedor, com revisão humana, bloqueio de alegações de estoque em texto livre (`422`) e eventos imutáveis.

#### Onda 3 — Conciliação fiscal documental

- [PR #114](https://github.com/IsraelSiq/supplyhub/pull/114) (`#52`; `0020`): confronto do snapshot do pedido, recebimento e documento fiscal, com XML de NF-e restrito à rota de conciliação e resolução auditada. Não consulta a SEFAZ nem compara ICMS isoladamente.

#### Ajustes da auditoria final

- [PR #116](https://github.com/IsraelSiq/supplyhub/pull/116) (`0021_fase2_audit_hardening`): reforça as políticas de RLS de jobs de ingestão, solicitações LGPD, perfis de fornecedores e snapshots de preços. Os ajustes também restringem ofertas públicas a fornecedores ativos e corrigem a seleção de abas XLSX e a importação de catálogo. Veja os [detalhes da auditoria](docs/fase-2.md#ajustes-da-auditoria-final).

**Validação em produção real pendente:** S3, Resend, ClamAV, HTTPS e dispositivos físicos. Veja o [guia técnico da Fase 2](docs/fase-2.md#validação-em-produção).

---

### Fase 3 (Semana 3) — Escala de catálogo, inteligência comercial, logística e BI

**Volume:** 19 issues (19 P2)\
**Objetivo:** Transformar o operacional B2B em plataforma completa com PIM avançado, XML de NF-e, webhooks, inteligência de preços, logística e dashboards dedicados por perfil.

#### PIM avançado (5 issues)

- **#27** `[P2, pim]` Normalizar marcas e fabricantes no catálogo global
- **#29** `[P2, pim]` Calcular completude e qualidade dos dados do catálogo
- **#30** `[P2, pim]` Versionar alterações de produtos e ofertas
- **#31** `[P2, pim]` Modelar variações de produtos e associação de ofertas
- **#33** `[P2, pim]` Sugerir e revisar duplicatas do catálogo global

#### Integrações de dados (2 issues)

- **#34** `[P2, integrations]` Importar XML de produtos e NF-e com validação fiscal não prescritiva
- **#37** `[P2, integrations, security]` Publicar API de sincronização e webhooks versionados

#### Fornecedores, estoque e marketplace B2B (4 issues)

- **#47** `[P2, suppliers]` Registrar ocorrências e resolução de problemas com fornecedores
- **#54** `[P2, suppliers]` Definir indicadores objetivos de desempenho do fornecedor
- **#56** `[P2, inventory]` Notificar mudanças relevantes e disponibilidade desatualizada
- **#61** `[P2, marketplace]` Definir cancelamento e devolução no marketplace B2B

#### Inteligência comercial e IA assistida (4 issues)

- **#58** `[P2, intelligence]` Exibir radar de oportunidades de compra com evidências
- **#62** `[P2, intelligence, security]` Mostrar competitividade ao fornecedor usando referências públicas
- **#64** `[P2, intelligence]` Sugerir produtos equivalentes com critérios explicáveis
- **#42** `[P2, ai]` Sugerir enriquecimento de produtos com revisão humana _(usa #45)_

#### Logística e BI por perfil (4 issues)

- **#66** `[P2, logistics]` Modelar remessas, rastreamento e comprovante de entrega
- **#65** `[P2, bi]` Ampliar monitor administrativo com métricas de saúde e crescimento
- **#69** `[P2, bi]` Criar painel do fornecedor com ofertas e desempenho
- **#75** `[P2, bi]` Criar painel do comprador com compras e cotações

**Epics fechados ao final da Fase 3:** `#19` (Fornecedores), `#23` (Inteligência comercial e de preços), `#25` (Dashboards e BI por perfil)

---

### Fase 4 (Semana 4) — Pesquisas estratégicas e automações avançadas (P3)

**Volume:** 13 issues (2 P2 research, 11 P3)\
**Objetivo:** Concluir todas as pesquisas técnicas (podem rodar em paralelo e consomem pouca cota) e entregar as últimas features P3 de maior especificidade.

#### Pesquisas técnicas e de produto (9 issues `kind:research` — baixo consumo de cota)

- **#35** `[P2, integrations, research]` Pesquisar conectores ERP e fontes de dados autorizadas
- **#77** `[P2, ai, research, security]` Pesquisar provedores/modelos de IA e política de dados
- **#43** `[P3, ai, research]` Pesquisar busca e correspondência de imagens oficiais licenciadas
- **#55** `[P3, marketplace, research]` Pesquisar pagamentos, comissões e liquidação multivendedor
- **#59** `[P3, inventory, research]` Pesquisar estoque multi-local, movimentações e previsão de reposição
- **#63** `[P3, marketplace, research]` Pesquisar escopo e requisitos de marketplace B2C
- **#72** `[P3, logistics, research]` Pesquisar APIs de frete e transportadoras para o Brasil
- **#78** `[P3, procurement, research]` Pesquisar controle financeiro de compras pagas fora da plataforma
- **#79** `[P3, pim, research]` Pesquisar catálogos segmentados por canal e regras de compartilhamento

#### Features avançadas P3 (4 issues)

- **#39** `[P3, integrations]` Definir e publicar formato XML próprio de catálogo
- **#44** `[P3, ai, security]` Criar assistente operacional read-only com ações confirmadas
- **#67** `[P3, logistics]` Integrar tracking de transportadora por adaptadores autorizados _(usa #66 e #72)_
- **#76** `[P3, procurement]` Adicionar regras avançadas de aprovação por valor e departamento _(usa #49)_

**Epics fechados ao final da Fase 4:** `#15` (PIM), `#16` (Integrações), `#17` (IA governada), `#20` (Procurement), `#21` (Marketplace B2B), `#22` (Disponibilidade e abastecimento), `#24` (Logística e rastreamento)

---

### Como otimizar a cota semanal durante a execução

1. **Agrupar ajustes pequenos em lotes:** a Onda 1 agrupou correções relacionadas de busca/produto e de interface/admin em PRs.
2. **Pesquisas em lote leve:** as 9 issues `kind:research` da Fase 4 não precisam de banco/CI pesado e podem ser entregues de forma enxuta.
3. **Checkpoint ao fim de cada semana:** se a cota semanal acabar antes do previsto ou sobrar espaço, a fila já está ordenada por dependência (o que sobrar escorrega para o topo da semana seguinte sem retrabalho).
