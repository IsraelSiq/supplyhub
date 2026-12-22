# Fase 1 pós-MVP — Guia técnico

O código da Fase 1 do [roadmap semanal](../README.md#fase-1-semana-1--segurança-fundação-de-plataforma-e-ganhos-rápidos-de-ux)
está na `main` (PRs #93 a #100). É uma etapa posterior ao MVP do [blueprint](blueprint.md).
A Onda 4 não está concluída: falta validar a entrega real de e-mail e o compartilhamento manual
via WhatsApp ([#84](https://github.com/IsraelSiq/supplyhub/issues/84)), além do app em HTTPS de
produção e em celulares físicos ([#87](https://github.com/IsraelSiq/supplyhub/issues/87)).

## Migrations

Antes de iniciar a versão, aplique `npm run db:migrate` com a conexão PostgreSQL 16 de
migração. Em banco novo, o Drizzle aplica toda a sequência desde `0000`; em instalação
existente, aplica apenas as migrations pendentes. A Fase 1 acrescentou:

| Migration                                                                                                     | O que adiciona                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`0005_private_storage`](../drizzle/0005_private_storage.sql)                                                 | Metadados de objetos privados, quarentena e retenção.                               |
| [`0006_audit_versioning_and_session_revocation`](../drizzle/0006_audit_versioning_and_session_revocation.sql) | Contrato versionado de auditoria e estado de revogação de sessão.                   |
| [`0007_outbox_worker_observability`](../drizzle/0007_outbox_worker_observability.sql)                         | Controle de processamento, tentativas, correlação e falhas terminais do outbox.     |
| [`0008_lgpd_lifecycle`](../drizzle/0008_lgpd_lifecycle.sql)                                                   | Solicitações LGPD e campos para exportação e anonimização.                          |
| [`0009_complete_rls_and_rate_limits`](../drizzle/0009_complete_rls_and_rate_limits.sql)                       | Matriz final de políticas e privilégios, mais contadores persistidos de rate limit. |

## Configuração por ambiente

Use [`.env.example`](../.env.example) para iniciar o ambiente local. Configure as variáveis
necessárias no deploy; não publique segredos nem os coloque em variáveis `NEXT_PUBLIC_*`.

| Variável                                                                                                                    | Uso                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                                                                              | Conexão PostgreSQL do servidor. Para papéis e permissões de migração, consulte [Autenticação e empresas](../src/modules/auth-orgs/README.md#postgres-e-fronteira-de-confiança).     |
| `NEXT_PUBLIC_APP_URL`                                                                                                       | URL pública do app para os links dos convites; deve usar HTTPS em produção.                                                                                                         |
| `NOTIFICATIONS_PROCESS_SECRET`                                                                                              | Segredo de pelo menos 32 caracteres para autenticar o disparo agendado do worker.                                                                                                   |
| `NOTIFICATIONS_MAGIC_SECRET`                                                                                                | 32 bytes aleatórios em hexadecimal (64 caracteres) para gerar links de convite. Use um valor separado do segredo do worker e mantenha-o estável enquanto houver entregas pendentes. |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL`                                                                                       | Credencial e remetente verificado para entrega real de e-mail. Sem chave, somente desenvolvimento/teste usa o sink local em memória.                                                |
| `AUTH_ORIGIN`, `TRUST_PROXY`                                                                                                | Origem pública exata quando configurada; use `TRUST_PROXY=1` somente atrás de proxy confiável que sobrescreve os cabeçalhos encaminhados.                                           |
| `STORAGE_DRIVER`, `STORAGE_LOCAL_DIR`, `STORAGE_MAX_BYTES`                                                                  | Driver local por padrão fora de produção (`.private-storage/`), S3 em produção e limite padrão de 10 MiB.                                                                           |
| `STORAGE_S3_ENDPOINT`, `STORAGE_S3_REGION`, `STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY` | Endpoint HTTPS, região, bucket privado e credenciais dedicadas. Veja [Storage privado](storage-privado.md) para R2 e Supabase Storage.                                              |
| `AUDIT_RETENTION_DAYS`, `LGPD_FISCAL_RETENTION_DAYS`, `LGPD_RESPONSE_DEADLINE_DAYS`, `LGPD_EXPORT_RETENTION_DAYS`           | Padrões provisórios de 365, 1825, 15 e 15 dias, respectivamente. Veja [prazos e limites LGPD](lgpd.md#2-prazos-provisórios-configuráveis-por-ambiente).                             |

## Storage e ciclo LGPD

O [storage privado](storage-privado.md) guarda os objetos no bucket e os metadados
em `private_storage_objects`. Somente rotas de domínio autorizadas servem downloads
por proxy sem cache, revalidando a sessão, organização e entidade. Quarentena e
retenção bloqueiam o download; expirar não equivale a apagar fisicamente o objeto.

Em [Privacidade e LGPD](lgpd.md), o titular ou gestor autorizado acompanha solicitações,
baixa exportações JSON privadas e pede anonimização. O pacote expira e seu download
revalida o escopo; a anonimização invalida exportações afetadas, revoga sessões e
preserva pedidos e snapshots fiscais imutáveis. A anonimização de organização também
suspende a empresa. Prazos provisórios precisam de validação jurídica/DPO.

## Sessões, auditoria e isolamento

- **Sessões:** a moderação revoga as sessões da empresa ao suspender ou reativar
  sua conta. Uma sessão anterior não volta a valer com a reativação; o usuário precisa entrar novamente.
- **Auditoria:** eventos críticos usam `audit_logs` com `schema_version = 1`, ação,
  entidade, resultado, origem, `correlation_id` e `retain_until`. A API retorna
  `X-Correlation-Id` para rastreamento. Metadados são sanitizados; não envie
  segredos, tokens nem dados pessoais brutos para a auditoria.
- **RLS:** a [matriz de testes](../tests/rls-matrix.test.ts) cobre as tabelas da aplicação
  nos schemas `public` e `supplyhub_auth`, com perfis de gestão, comprador,
  fornecedor, leitura e empresa suspensa, além de convites por link mágico.
  Use `withTenant` para operações do tenant e mantenha os caminhos privilegiados
  no servidor. Catálogo canônico é compartilhado, ofertas são isoladas por
  fornecedor e RFQs, propostas e pedidos têm políticas para participantes autorizados.
  Credenciais, sessões, contadores, auditoria e outbox não são expostos ao papel
  `supplyhub_tenant`; metadados de documentos e storage têm acesso restrito por coluna e política.
- **Rate limits:** as [23 combinações de método e rota](../src/modules/platform/rate-limit.ts)
  usam janelas fixas e contadores atômicos em `supplyhub_auth.route_rate_limit_buckets`,
  compartilhados pelas réplicas. As chaves são derivadas de rota e escopo (IP,
  sessão validada, convite ou worker); trocar o ID de um recurso não reinicia a cota.
  O limite retorna `429` com `Retry-After` e cabeçalhos `X-RateLimit-*`; se o limite
  não puder ser consultado, a operação protegida falha com `503`.

## Ajustes finais do catálogo

O [PR #102](https://github.com/IsraelSiq/supplyhub/pull/102) alinhou a validação de
ofertas na API e na importação CSV ao limite de inteiros do PostgreSQL:
2.147.483.647 para preços em centavos, pedido mínimo e quantidades das faixas.
Esse limite não se aplica à quantidade da embalagem, que aceita decimais.
A busca textual preserva a combinação de termos de produto e categoria e mantém
a expressão de produto compatível com o índice GIN
`canonical_products_search_tsv_idx`. O cadastro por `POST /api/products` é
permitido a fornecedores autorizados e à administração da plataforma.

## Worker de notificações e fila de falhas

Agende `POST /api/notifications/process` com
`Authorization: Bearer <NOTIFICATIONS_PROCESS_SECRET>`. O worker usa a tabela
`outbox_events` no PostgreSQL, sem serviço de fila separado. Cada chamada
reivindica até 10 eventos com lease de cinco minutos. Retentativas usam
backoff exponencial, com até cinco tentativas por padrão e timeout de 30
segundos por job. O ID do evento é a chave de idempotência no Resend.

Acompanhe atraso, duração, sucesso, retentativas e falhas no painel `/admin`
ou em `GET /api/admin/outbox` (administração da plataforma). Use o ID de
correlação para localizar os logs estruturados; erros são sanitizados antes
de registro e exibição. Não registre o corpo da resposta do worker, que pode
conter um link de acesso.

Falhas terminais permanecem em `outbox_events` com status `FAILED`. Após corrigir a
causa, reencaminhe pela fila de falhas em `/admin` ou por
`POST /api/admin/outbox/:id/requeue`; o reenvio é auditado. A listagem de
cotações indica falhas de envio. Veja o [guia de notificações](../src/modules/notifications/README.md)
para o ciclo de convite e as diferenças entre os canais.

## Catálogo, busca e interface

- A busca preserva filtros e página na URL ao abrir e voltar do detalhe de um produto.
  Preço mínimo/máximo é informado em reais; com faixa ativa, ofertas sob cotação
  só entram quando a opção correspondente está marcada. Os atalhos de catálogo e
  admin respeitam permissões. Visitantes podem entrar ou se cadastrar no detalhe e
  retornar ao produto para iniciar uma cotação se tiverem permissão.
- O [CSV de exportação](../README.md#exportação-de-catálogo-por-csv) inclui apenas as ofertas
  da empresa fornecedora da sessão e pode ser usado na reimportação.
- O cabeçalho mostra **Pedidos** para compradoras e **Sair** fora do menu da conta.
  A Onda 1 também corrigiu o aviso de hidratação no atributo `style` e tornou
  explícito o erro de atributo inválido no admin de categorias.
