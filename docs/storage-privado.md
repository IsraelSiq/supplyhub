# Storage privado

O módulo `@/modules/storage` é exclusivo do servidor (runtime Node.js). Não
publica rotas genéricas nem expõe a chave do objeto. Use-o nas rotas do domínio
que possui o documento ou a mídia:

- Crie o serviço com `createPrivateStorage(autorizarEntidade, scanner)`. A cada
  operação, o módulo resolve a sessão atual; o callback deve buscar a entidade
  no servidor e verificar seu vínculo com a organização do usuário e sua
  permissão para `upload`, `download` ou `delete`. Não aceite um ID de organização
  do cliente nem autorize apenas pela existência de um UUID.
- `upload(entidade, file, retainUntil)` exige uma data de retenção futura definida
  pelo domínio. Valida as assinaturas binárias de PDF, PNG, JPG/JPEG e WEBP e
  exige a extensão correspondente. O MIME declarado no upload é ignorado. O
  limite padrão é 10 MiB (`STORAGE_MAX_BYTES=10485760`); configure também um
  limite de corpo na entrada, antes de carregar ou interpretar o multipart.
- `download(entidade, id)` devolve uma resposta proxy privada, sem cache,
  como anexo. Não existe link ao bucket: cada acesso revalida sessão,
  organização, entidade, quarentena e retenção; acessos negados ou expirados
  recebem `StorageError` 404. O proxy usa memória proporcional ao arquivo.
- Sem scanner, o upload fica `PENDING` e não pode ser baixado. Injete um scanner
  que só retorne `CLEAN` após a inspeção; `REJECTED` recusa o upload sem persistir
  o arquivo. Uma falha do scanner também aborta o upload. O módulo não inclui
  um antivírus nem um processo de reclassificação de objetos pendentes.
- `delete(entidade, id)` remove o objeto privado antes de remover os metadados.
  Se falhar na remoção dos metadados, a operação pode ser repetida. O vencimento
  bloqueia o download, mas não exclui fisicamente: o consumidor deve programar
  a limpeza conforme a sua política. Antes de excluir uma organização, remova
  seus objetos usando o storage; a FK impede deixar arquivos órfãos.

## Formatos específicos da Fase 2

PDF, PNG, JPG/JPEG e WEBP continuam sendo os formatos padrão. As exceções
abaixo são autorizadas explicitamente no domínio, sem ampliar o upload genérico:

| Fluxo                | Formato e limite                                                      | Validação                                                                                                                                                                                               |
| -------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ingestão de catálogo | CSV e XLSX de até 5 MiB                                               | O XLSX passa pela validação da estrutura do arquivo e pelos limites de descompactação, abas e células. Os jobs guardam o arquivo-fonte no storage privado; essa validação não é uma inspeção antivírus. |
| Conciliação fiscal   | XML de NF-e de até 1 MiB (ou menos, se o limite do storage for menor) | Apenas na rota de conciliação. O parser rejeita DTDs e XML malformado. Com `ORDER_ATTACHMENT_CLAMAV=1`, o XML também passa pela inspeção ClamAV.                                                        |

Para limites, configuração e verificações ainda pendentes em produção, consulte
o [guia técnico da Fase 2](fase-2.md).

## Drivers e isolamento

Em desenvolvimento e CI, o driver padrão escreve em `.private-storage/`.
Se definir `STORAGE_LOCAL_DIR`, use um diretório exclusivo, fora de `public/`
e de qualquer diretório servido pelo proxy web.

Em produção, configure `STORAGE_DRIVER=s3` e mantenha o bucket privado, sem
URLs públicas, ACLs públicas ou domínio público. Use uma credencial dedicada
com leitura, gravação e remoção de objetos só nesse bucket. Configure
`STORAGE_S3_BUCKET`, `STORAGE_S3_ACCESS_KEY_ID` e `STORAGE_S3_SECRET_ACCESS_KEY`
apenas no servidor, sem prefixo `NEXT_PUBLIC_`.

| Provedor         | `STORAGE_S3_ENDPOINT`                                     | `STORAGE_S3_REGION`              |
| ---------------- | --------------------------------------------------------- | -------------------------------- |
| Cloudflare R2    | `https://<account-id>.r2.cloudflarestorage.com`           | `auto`                           |
| Supabase Storage | `https://<project-ref>.storage.supabase.co/storage/v1/s3` | Região do endpoint S3 do projeto |

O módulo usa a conexão de servidor do Postgres, com filtros por
organização e entidade. A tabela de metadados tem RLS habilitado. A partir da
migration `0009`, o papel `supplyhub_tenant` pode ler somente colunas
selecionadas (`id`, `organization_id`, `entity_type`, `entity_id`, `mime`,
`size_bytes`, `retain_until`, `scan_status`, `created_at`) das linhas da
própria organização, sem `object_key` nem `sha256` e sem acesso a objetos de
exportação LGPD. Upload, download e exclusão continuam passando pelo serviço
privado. Consulte o [ciclo LGPD](lgpd.md) e o
[guia técnico da Fase 1](fase-1.md).
