# Nimbo na Discloud

O adaptador de hospedagem agora faz parte do projeto e das Releases oficiais, em `scripts/discloud`. Desenvolvimento local continua com `npm.cmd run dev`; a Discloud inicia o supervisor `scripts/discloud/entry.mjs`.

## Preparar o pacote inicial

Execute na pasta do projeto:

```powershell
npm.cmd ci
npm.cmd run build
$env:DISCLOUD_APP_ID = "nimbo"
npm.cmd run package:discloud
```

O ZIP fica em `work/Nimbo-Discloud-VERSAO.zip`. Ele contém código compilado, migrações, o adaptador e um Dockerfile. Não contém `.env`, SQLite, dados de clientes, dependências Windows nem credenciais. Credenciais são configuradas no painel da hospedagem. O empacotador usa o lock da própria versão, sem duplicar entradas.

Para o primeiro envio, configure `PUBLIC_ORIGIN`, os dados do Discord e as variáveis descritas em `.env.example`. O primeiro administrador usa `NIMBO_BOOTSTRAP_ADMIN_NAME`, `NIMBO_BOOTSTRAP_ADMIN_EMAIL` e `NIMBO_BOOTSTRAP_ADMIN_PASSWORD`; não existe senha padrão. Essas variáveis só são usadas quando ainda não há administrador. Preserve a chave de criptografia do Discord em todas as operações.

Código executado: `/app`. Dados e histórico: `/home/discloud/nimbo`. O serviço exige a montagem gravável do volume `/home/discloud`. SQLite: `data/nimbo.db`. Use uma única instância.

## Atualização pelo painel

Configure juntos `DISCLOUD_APP_ID` e `DISCLOUD_API_TOKEN`, com acesso à própria aplicação. O token não é enviado ao navegador ou ao processo do bot.

1. A administração solicita uma Release estável do repositório oficial `ElorinDev/Nimbo`. O serviço verifica identidade, manifesto e SHA-256.
2. Prepara código e eventuais dependências Linux em pasta separada. Uma mudança só no número da versão não reinstala dependências. Se a versão exigir um Node mais recente, a preparação é recusada antes de parar o bot.
3. Conclui requisições, para o bot e fecha as conexões. Cria um backup consistente do SQLite e registra uma assinatura das contas, servidores, assinaturas e histórico. Nenhum registro privado entra no recibo de publicação: somente nomes de colunas, contagens e hashes.
4. Guarda os pacotes anterior e novo no volume. Renova os timestamps do ZIP, inclusive em rollback, para que arquivos antigos possam substituir os atuais quando necessário.
5. Usa `PUT /v2/app/{id}/commit` para copiar os arquivos e `PUT /v2/app/{id}/restart` para ativar o supervisor. Este fluxo usa as rotas documentadas da API e não aciona separadamente o botão Rebuild ou o formulário de Commit do painel da Discloud. O processamento interno do pacote é responsabilidade da hospedagem.
6. O novo supervisor exige a mesma identidade persistente e o banco anterior. Aplica as migrações, verifica os registros preservados e a saúde do portal e só então libera o acesso e reconecta o bot.
7. O pacote inclui o inventário e os hashes das migrações. Arquivos de migrações que sobrarem de uma versão recusada são movidos para uma pasta de preservação, fora do caminho executado pelo Prisma. O retorno usa o esquema já presente no snapshot.
8. Antes da liberação de gravações, uma falha retoma código, dependências e banco anteriores. Depois da liberação, o banco não é restaurado automaticamente.

O adaptador da nova Release também é atualizado. O pacote gera um pequeno ponto de entrada compatível com imagens antigas que iniciavam `hosting/discloud/service.mjs`.

## Recuperação e manutenção da imagem

`commit` e `restart` são operações diferentes de reconstruir a imagem. Não use um novo upload completo ou o formulário de Commit da Discloud como substituto deste fluxo normal: no incidente de 05/12/2026, essa publicação iniciou com um volume vazio. O banco foi recuperado de um backup externo consistente.

Uma reconstrução ou troca da imagem base é uma manutenção separada. Ela pode repor o código originalmente incorporado à imagem. Antes dela, preserve externamente o SQLite consistente e o histórico, prepare um pacote atual e homologue a preservação do volume. Não exclua a aplicação para atualizar.

O recibo de publicação impede que uma atualização com volume ausente crie silenciosamente outro banco ou outro administrador. Se o envio ou reinício ficar sem confirmação, o serviço mantém o trabalho em recuperação e não executa arquivos parcialmente copiados. Confira estado e logs antes de repetir.

O arquivo `work/updates/discloud-install-suspended.json`, quando presente no diretório de dados, impede novas instalações antes da preparação. Ele não deve ser removido até concluir a homologação. `npm run update:recover` na hospedagem informa o estado; não apaga a trava nem substitui arquivos automaticamente.

Backups no volume não substituem uma cópia externa periódica. Nunca copie um SQLite aberto como método de backup. O serviço usa a API de backup do SQLite com as conexões da aplicação encerradas.

## Verificação

```powershell
npm.cmd run check
npm.cmd run build
npm.cmd run package:discloud
```

Os testes incluem cópia seguida de reinício, renovação de timestamps em rollback, assinatura dos dados, volume ausente, dependências interrompidas, rejeição do provedor e recuperação antes de reabrir o portal. Testes reais na hospedagem usam uma aplicação separada e registros fictícios.

Referências: [Dockerfile, permissões e volume da Discloud](https://docs.discloud.com/configurations/dockerfile), [rotas oficiais de aplicações](https://github.com/discloud/discloud.app/blob/main/packages/api-types/rest/v2/routes/App.ts).
