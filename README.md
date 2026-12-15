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
npm run db:seed      # 2 segmentos (1 regulado, 1 comum), produtos, fornecedores e comprador
npm run dev          # http://localhost:3000
```

`GET /api/health` mostra se o app está conectado ao banco.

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
- Tabelas de tenant carregam `organization_id` (RLS chega no PR 2).
- Alterou `src/db/schema`? Rode `npm run db:generate` e commite a migration; o CI falha se faltar.
- Venda restrita: `categories.restriction_level` + `canonical_products.restricted` e
  `required_buyer_doc_types`. Nesta fase só o selo aparece; a verificação documental é da Fase 2.

## Roadmap da Fase 1

1. **Fundação** (este PR): projeto, schema completo, seed, CI e shell navegável.
2. `auth-orgs` · 3. `catalog` base · 4. produtos e ofertas · 5. busca · 6. `rfq` + `matching` ·
3. `notifications` (e-mail + link fácil para WhatsApp) · 8. `quotes` · 9. comparador ·
4. `orders` · 11. QA e endurecimento.
