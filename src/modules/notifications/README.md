# Notificações — Fase 1

- Enfileire com `OutboxService.enqueue`. Um `idempotencyKey` estável por
  operação e destinatário evita duplicatas do mesmo tipo, agregado e canal.
  Para incluir a criação do evento na transação de domínio, use
  `createDrizzleOutboxStore(tx)` com a transação existente.
- Agende `POST /api/notifications/process` com
  `Authorization: Bearer <NOTIFICATIONS_PROCESS_SECRET>` (segredo com pelo
  menos 32 caracteres). Cada execução reivindica até 10 eventos. Eventos
  abandonados voltam a ser elegíveis após cinco minutos; o identificador do
  outbox é também a chave de idempotência no Resend. O worker usa o Postgres
  para coordenar réplicas e retentar com backoff. Falhas terminais ficam no
  outbox e podem ser reencaminhadas pelo admin após corrigir a causa. Veja o
  [guia técnico](../../../docs/fase-1.md#worker-de-notificações-e-fila-de-falhas)
  para métricas, logs sanitizados e operação da fila.
- Configure `RESEND_API_KEY` e `RESEND_FROM_EMAIL` (remetente verificado).
  Em desenvolvimento/teste sem chave, os e-mails vão para um sink local em
  memória, sem rede e sem logs. Em produção, a ausência de chave não é
  tratada como envio bem-sucedido.
- Convites enfileirados recebem `inviteId`, nunca o link mágico. Configure
  `NOTIFICATIONS_MAGIC_SECRET` (32 bytes aleatórios em hexadecimal, distinto
  do segredo do processador) e `NEXT_PUBLIC_APP_URL` (HTTPS em produção). O
  processador deriva o mesmo token opaco em retentativas e entre canais,
  persiste apenas seu hash SHA-256 no convite e não substitui tokens ativos,
  expirados ou revogados de uma entrega anterior. Mantenha a chave estável
  enquanto houver convites pendentes. Não emita um token independente para o
  mesmo convite antes do processamento do outbox.
- O fluxo de RFQ consome a URL `/r/<token>` (a tela de resposta pertence ao
  módulo RFQ). Ela deve enviar o token no corpo do POST
  `/api/notifications/magic-links/verify` sem registrá-lo. O token dura até
  24 horas por padrão, limitado pelo prazo da RFQ. O fechamento da RFQ deve
  chamar `revokeRfqTokens`; a verificação também rejeita RFQs não abertas.
  A rota tem limite persistido de 20 requisições por minuto por IP e
  convite identificado, além do limite de 10 verificações por minuto no
  serviço de tokens. Tentativas rejeitadas têm cota separada das
  verificações válidas no serviço. Fora da Vercel, defina `TRUST_PROXY=1`
  somente se todo o tráfego passar por um proxy confiável que sobrescreva
  `X-Forwarded-For` e `X-Real-IP` recebidos do cliente.
- WhatsApp é manual: `POST /api/notifications/whatsapp-link` formata
  `{ event, phone? }` em um link `wa.me` e não envia mensagem. Para eventos
  enfileirados, a URL gerada é devolvida somente ao processador autenticado;
  não persista sua resposta nem registre seu corpo. Eventos `IN_APP`
  ficam disponíveis no outbox com status `SENT`; a interface consumidora
  ainda não faz parte deste módulo.
