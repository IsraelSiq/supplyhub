# Autenticação e empresas

- Cadastro: `/cadastro` → `POST /api/auth/register`. Cria empresa, usuário, credencial e vínculo `OWNER` na mesma transação.
- Login e saída: `/login`, `POST /api/auth/login` e `POST /api/auth/logout`. O cookie HTTP-only é vinculado a um único membership, expira em sete dias e é revogado ao sair. O login usa o vínculo não suspenso mais antigo do usuário; não há troca de empresa nesta entrega.
- Perfil: `/empresa`, `GET /api/organizations/me` e `PUT /api/organizations/me`. O PUT substitui as áreas de cobertura e só altera os endereços adicionais se `addresses` for enviado. Uma lista vazia remove todos os endereços adicionais. Todos os papéis leem o próprio perfil; apenas `OWNER` e `ADMIN` editam.

## Postgres e fronteira de confiança

Aplique as migrations com o usuário proprietário das tabelas, com permissão de criar e conceder o papel `supplyhub_tenant` (ou com o papel já provisionado e permissão para concedê-lo). Por padrão a aplicação usa esse mesmo usuário em `DATABASE_URL`. Se rodar com outro usuário de aplicação, ele deve poder assumir `supplyhub_tenant` e ter os privilégios de bootstrap e autenticação necessários.

Resolva a identidade via sessão no servidor e execute acesso a registros da empresa por meio de `withTenant`. O helper usa uma transação com `SET LOCAL ROLE supplyhub_tenant`, configura o usuário e a empresa apenas nessa transação e verifica o vínculo atual. As tabelas de negócio usam RLS; o catálogo compartilhado possui políticas próprias e RFQs, cotações e pedidos admitem acesso dos participantes autorizados. Não use a conexão privilegiada diretamente para operações de perfil. Cadastro, lookup de credenciais e sessões, auditoria, outbox e seed são operações privilegiadas. A credencial do banco não é exposta aos clientes. Não exponha o schema `supplyhub_auth` em APIs de dados.

As sessões existentes da empresa são revogadas tanto na suspensão quanto na reativação. A reativação não restaura sessões antigas. Para auditoria versionada e a matriz de RLS, veja o [guia técnico da Fase 1](../../../docs/fase-1.md#sessões-auditoria-e-isolamento).

Os limites das APIs sensíveis são persistidos no Postgres e compartilhados entre réplicas. O [inventário por método](../platform/rate-limit.ts) cobre 23 combinações de método e rota. As cotas autenticadas incluem a empresa e o usuário da sessão validada; links mágicos de convites identificados têm cotas próprias. Configure `TRUST_PROXY=1` apenas quando o proxy confiável substituir os headers de encaminhamento. Sem um IP confiável, tráfego anônimo sem convite identificado usa uma cota compartilhada por rota. Um `429` indica quando tentar de novo no header `Retry-After`.

Use HTTPS em produção. Se `AUTH_ORIGIN` estiver definido, ele deve ser a origem pública exata (por exemplo, `https://app.example.com`, sem barra final). Sem essa configuração, a aplicação aceita requisições do navegador com `Sec-Fetch-Site: same-origin` e uma origem HTTP(S) válida, mesmo atrás de um proxy que reescreva o host. Para clientes sem esse cabeçalho, compara a origem com `X-Forwarded-Host` (ou `Host`) e `X-Forwarded-Proto` quando presente. O login limita tentativas por e-mail e IP. No proxy público, sobrescreva os cabeçalhos encaminhados com os valores verificados, incluindo `X-Forwarded-For` com o IP do cliente, e bloqueie acesso direto ao servidor Next.js. Aplique também limites de requisições na borda para abuso distribuído de login e cadastro.

## Testes

```sh
npm run db:up
AUTH_ORGS_TEST_DATABASE_URL=postgres://supplyhub:supplyhub@localhost:5432/supplyhub npm test
```

A suíte de integração cria e descarta um banco isolado no servidor de testes e aplica as migrations reais. Use um Postgres 16 de teste com permissões de `CREATEDB` e de provisionamento do papel; sem `AUTH_ORGS_TEST_DATABASE_URL`, apenas os testes sem Postgres rodam.
