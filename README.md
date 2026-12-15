# SupplyHub

**Universal Supply Marketplace**: plataforma B2B multi-segmento de catálogo e cotações.
Fornecedores de qualquer área cadastram e expõem seus produtos; empresas compradoras buscam,
enviam a cotação para fornecedores escolhidos (ou para todos os elegíveis) e comparam propostas
com frete, descontos por quantidade, prazo e condições de pagamento B2B.

O blueprint aprovado (produto, arquitetura e plano de entregas) está em [`docs/blueprint.md`](docs/blueprint.md).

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
npm run db:migrate   # aplica as migrations de drizzle/
npm run db:seed      # catálogo, contas e cotação de demonstração
npm run dev          # http://localhost:3000
```

`GET /api/health` mostra se o app está conectado ao banco.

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
  app/            rotas (App Router): home, /buscar, /segmentos, /cotacoes, /fornecedores, /api/health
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
  `required_buyer_doc_types`. Nesta fase só o selo aparece; a verificação documental é da Fase 2.

## Roadmap da Fase 1

1. **Fundação** (este PR): projeto, schema completo, seed, CI e shell navegável.
2. `auth-orgs` · 3. `catalog` base · 4. produtos e ofertas · 5. busca · 6. `rfq` + `matching` ·
3. `notifications` (e-mail + link fácil para WhatsApp) · 8. `quotes` · 9. comparador ·
4. `orders` · 11. QA e endurecimento.
