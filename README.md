# Nimbo

Portal web de Clientes e Administração integrado ao bot de Discord Nimbo. A interface usa React e Vite, a API usa Node.js, TypeScript e Express, e os dados ficam em SQLite com Prisma.

## Abrir o portal

Execute na pasta do projeto com Node.js LTS 24.17 ou superior.

```powershell
cd E:\Projetos\ElorinDev\Nimbo
npm.cmd ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm.cmd run dev
```

Abra [http://localhost:3000](http://localhost:3000). O comando prepara o cliente Prisma, aplica as migrações e inicia o portal e a conexão do bot. No PowerShell, os exemplos usam o lançador `npm.cmd` incluído no Node.js.

No primeiro acesso, crie seu nome, email e senha de administrador. Essa conta administra o portal. A criação inicial é permitida a partir do computador que executa o Nimbo. O login utiliza contas locais com email e senha.

## Administração e clientes

- **Visão geral** apresenta o estado real do bot, os servidores disponíveis e a atividade recente.
- **Clientes** permite cadastrar contas, editar seus dados, redefinir a senha, suspender o acesso e escolher seus servidores.
- **Servidores** apresenta as comunidades conectadas ao bot e as configurações de cada uma.
- **Configurações** permite escolher `/ajuda`, um prefixo personalizado ou ambos.
- **Atividade** apresenta os 50 registros mais recentes disponíveis para a conta.
- **Minha conta** permite atualizar os dados e alterar a senha com confirmação da senha atual.

Um cliente recebe a conta criada pela administração e acessa os servidores atribuídos a ela. As permissões são verificadas pela API em cada operação. A suspensão da conta e a redefinição da senha revogam suas sessões.

## Conectar ao Discord

Preencha `DISCORD_TOKEN` e `DISCORD_APPLICATION_ID` no `.env`. O portal inicia e permite preparar as contas enquanto a conexão com o Discord é configurada. A seção de estado do bot informa quando ele está conectado.

No [Discord Developer Portal](https://discord.com/developers/applications), configure a aplicação e habilite **Message Content Intent** na seção Bot para utilizar prefixos. Defina `ENABLE_PREFIX_COMMANDS=false` para executar o bot com comandos de barra.

```powershell
npm.cmd run commands:register
```

O bot registra um único comando, `/ajuda`. A variável opcional `DISCORD_GUILD_ID` limita o registro ao servidor de desenvolvimento. Quando ela está vazia, o registro é global. Ao mudar do escopo de desenvolvimento para o global, remova o comando do escopo anterior para evitar duplicidade.

Depois de entrar no portal, use **Adicionar servidor** para instalar o Nimbo no Discord. Os escopos são `bot` e `applications.commands`, com as permissões Ver canais, Enviar mensagens, Inserir links e Ler histórico de mensagens. Os servidores conectados aparecem no portal, que atualiza os dados a cada 15 segundos e também oferece o botão Atualizar.

Em **Clientes**, crie ou edite uma conta e marque os servidores que ela pode administrar. Em **Configurações**, selecione o servidor, escolha a forma de acesso e salve. O prefixo aceita até 12 caracteres e passa pela mesma validação usada pelo bot. As alterações são persistidas no banco consultado pelo Discord.

No Discord, `/ajuda` também abre os menus do bot. Membros com Gerenciar servidor podem alterar as configurações por esse caminho. No modo Somente prefixo, `/ajuda` informa o prefixo correto e oferece recuperação administrativa.

## Ambiente

| Variável                 | Uso                                                                       |
| ------------------------ | ------------------------------------------------------------------------- |
| `DATABASE_URL`           | Arquivo SQLite, com padrão `file:./data/nimbo.db`.                        |
| `PORT`                   | Porta do portal, com padrão `3000`.                                       |
| `HOST`                   | Interface de rede, com padrão local `127.0.0.1`.                          |
| `PUBLIC_ORIGIN`          | Endereço usado para acessar o portal, com padrão `http://localhost:3000`. |
| `DISCORD_TOKEN`          | Token do bot, utilizado pelo servidor.                                    |
| `DISCORD_APPLICATION_ID` | ID público da aplicação Discord.                                          |
| `DISCORD_GUILD_ID`       | Servidor opcional para registro de desenvolvimento.                       |
| `ENABLE_PREFIX_COMMANDS` | Habilita comandos por mensagem quando definido como `true`.               |

O `.env` e os arquivos de banco ficam fora do Git. As senhas são derivadas com scrypt e salt individual. As sessões usam cookies HttpOnly e SameSite, com tokens aleatórios armazenados como hash no banco. A API verifica origem e host, limita tentativas de autenticação e registra as alterações do portal.

Para uso em outro endereço, ajuste `HOST`, `PORT` e `PUBLIC_ORIGIN`. Em uma instalação com HTTPS, o endereço público HTTPS habilita cookies Secure.

## Banco normalizado

O modelo segue 1FN, 2FN e 3FN, com chaves primárias, estrangeiras e uma tabela de relacionamento para os vínculos de clientes.

| Tabela                   | Responsabilidade                                 |
| ------------------------ | ------------------------------------------------ |
| `guilds`                 | Identidade dos servidores Discord.               |
| `guild_command_settings` | Forma de acesso e prefixo de cada servidor.      |
| `users`                  | Identidade, papel e estado das contas do portal. |
| `password_credentials`   | Credencial de senha relacionada à conta.         |
| `web_sessions`           | Sessões e seus prazos de validade.               |
| `guild_assignments`      | Relação entre clientes e servidores.             |
| `audit_events`           | Histórico de operações do portal.                |

Os IDs do Discord são armazenados como texto. O banco local fica em `data/nimbo.db`. Para evoluir o modelo, altere `prisma/schema.prisma` e gere uma migração.

```powershell
npm.cmd run db:migrate -- --name descricao_da_alteracao
npm.cmd run db:generate
```

O destino previsto é MySQL. A migração envolve revisar os mapeamentos dos tipos, configurar seu provedor e driver, gerar o cliente e iniciar um histórico de migrações próprio do MySQL. Os registros que precisarem ser preservados serão transferidos por exportação e importação com validação. Consulte as [limitações do Prisma Migrate](https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/limitations-and-known-issues).

## Verificação e execução compilada

```powershell
npm.cmd run check
npm.cmd run build
npm.cmd run db:deploy
npm.cmd start
```

O build gera o servidor em `dist/` e a interface em `web/dist/`. `npm.cmd start` serve a interface compilada e inicia a conexão com o Discord. Use uma instância por porta. Para encerrar a instância iniciada no seu terminal, pressione Ctrl+C.

Os testes aplicam as migrações em bancos temporários e exercitam o cadastro inicial, autenticação, isolamento entre clientes, permissões, alteração de senha, suspensão de contas, persistência, auditoria e os comandos do Discord.
