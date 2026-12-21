# Central de negociação de RFQ

Cada convite tem uma negociação privada e independente. Podem acessá-la
os proprietários, administradores e agentes do lado correto (compras ou
vendas) do comprador e do fornecedor convidado. O link mágico da resposta
original não dá acesso à central. Fechar a cotação ou vencer seu prazo
encerra as alterações, mas preserva a consulta pelas partes que continuam
vinculadas.

Mensagens, contrapropostas e decisões são registros separados e imutáveis.
Cada contraproposta registra valor total, prazo de entrega, condições, autor e
validade (72 horas por padrão). Só a contraparte pode decidir uma versão
pendente e não expirada. Aceitar uma versão registra a decisão comercial
na central; não altera a proposta original nem fecha um pedido
automaticamente. Comparação e fechamento continuam nas telas existentes.

## Anexos

- O anexo pertence à negociação de um convite, mesmo quando vinculado à
  cotação inteira. Ele também pode ser associado a uma mensagem ou versão
  da contraproposta desse mesmo convite.
- Aceitamos PDF, PNG, JPG/JPEG e WEBP de até 10 MiB, identificados pelos
  bytes e pela extensão. Configure o proxy para aceitar esse tamanho de
  corpo nas rotas de anexos. O bucket continua privado e sem links públicos.
- Para disponibilizar downloads em produção, instale o ClamAV com assinaturas
  atualizadas (por exemplo, via `freshclam`) no runtime Node e defina
  `RFQ_ATTACHMENT_CLAMAV=1`. Apenas o resultado limpo libera o download.
  Arquivos classificados como maliciosos e PDFs criptografados são rejeitados; sem scanner
  disponível, com erro ou timeout de inspeção, ficam em quarentena. Não há
  liberação automática retroativa; após corrigir o scanner, reenvie o
  arquivo para uma nova inspeção.
- Links de download expiram em cinco minutos, exigem a mesma sessão que
  os gerou e revalidam o vínculo, o perfil, a quarentena e a retenção
  no momento do download. Tentativas negadas são registradas na auditoria.
- A janela provisória de acesso aos objetos limpos é de cinco anos a partir
  do envio. O vencimento bloqueia o download mas não apaga o objeto,
  o vínculo nem o histórico. Não habilite expiração automática de objetos
  desse fluxo no bucket. Não há exclusão pelo usuário ou purge automático:
  qualquer expurgo futuro exige procedimento aprovado que verifique bloqueios
  legais e preserve a trilha de evidência.
