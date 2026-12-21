# Documentos de fornecedores

Proprietários e administradores da organização fornecedora podem listar e
enviar documentos em `/api/organizations/me/supplier-documents`. O `POST`
aceita `multipart/form-data` com `type`, `validUntil` (AAAA-MM-DD) e
`file` (até 10 MiB, PDF, PNG, JPG/JPEG ou WEBP). Para substituir uma
versão, inclua o `replacesDocumentId` da versão atual do mesmo tipo. A versão
anterior continua no histórico com sua decisão original; a nova começa como
`PENDING`. O download autenticado é feito em
`/api/organizations/me/supplier-documents/:id`.

A administração da plataforma consulta as versões em
`GET /api/admin/supplier-documents?organizationId=...` e baixa o anexo
privado em `GET /api/admin/supplier-documents/:id`. A revisão é manual:
`PATCH /api/admin/supplier-documents/:id` com `status` (`APPROVED` ou
`REJECTED`) e `reason` obrigatório. A decisão registra quem revisou e
quando. Nenhum serviço de órgão regulador é consultado. A inspeção de arquivo
exigida para baixar o anexo verifica a assinatura binária e a extensão;
não é uma verificação documental nem uma inspeção antivírus.

A validade inclui o dia informado (UTC). O agendamento existente de
`POST /api/notifications/process` deve rodar regularmente. Ele enfileira,
um alerta por versão nas janelas de 30 a 8 e de 7 a 0 dias restantes.
Se a fila atrasar, o alerta ainda pode ser entregue ao e-mail atual da
organização enquanto a versão estiver vigente. Cada alerta é único, e
versões substituídas ou vencidas não geram novos envios. Alertas
não aprovam documentos, e o vencimento não altera a decisão histórica.

Os arquivos, inclusive os substituídos, ficam disponíveis até 365 dias após
o último dia de validade. Ao fim desse prazo ou após a anonimização da
organização, o mesmo worker remove os arquivos e o texto da revisão, mas
preserva o histórico de versões e decisões. Os eventos de auditoria seguem
a política de retenção de auditoria existente.
