# Nimbo

Bot de Discord com uma central de clientes e administração, navegação por botões e menus e um único comando, `ajuda`.

## Funcionalidades

- Central com identidade visual em azul e ciano e navegação privada nas interações.
- Menu Clientes com acesso do usuário, informações do servidor e instruções de uso.
- Menu Administração para membros com a permissão **Gerenciar servidor**.
- Acesso configurável por servidor com `/ajuda`, um prefixo personalizado ou ambos.
- Alteração do prefixo por formulário dentro do Discord.
- Persistência em SQLite com Prisma e migrações versionadas.

## Desenvolvimento local

Use Node.js 24.17 ou superior em uma versão LTS compatível com as dependências. Execute os comandos na raiz do projeto, em `E:\Projetos\ElorinDev\Nimbo`.

Os exemplos para PowerShell usam o lançador `npm.cmd`, incluído na instalação do Node.js.

```powershell
npm.cmd ci
Copy-Item .env.example .env
```

Preencha `DISCORD_TOKEN` e `DISCORD_APPLICATION_ID` no `.env`. Para testar o comando em um servidor específico, preencha também `DISCORD_GUILD_ID`. O arquivo `.env` está no `.gitignore`.

No [Discord Developer Portal](https://discord.com/developers/applications), crie a aplicação e o bot e habilite **Message Content Intent** na seção Bot para permitir comandos por prefixo. A variável `ENABLE_PREFIX_COMMANDS=true` habilita a leitura desses comandos. Para executar exclusivamente com comandos de barra, configure `ENABLE_PREFIX_COMMANDS=false`.

Instale o bot no servidor com os escopos `bot` e `applications.commands` e as permissões **Ver canais**, **Enviar mensagens**, **Inserir links** e **Ler histórico de mensagens**. O avatar aprovado está em `assets/nimbo-avatar.png` para configurar a imagem da aplicação no portal.

```powershell
npm.cmd run db:deploy
npm.cmd run commands:register
npm.cmd run dev
```

O registro publica somente `/ajuda` no escopo escolhido. Com `DISCORD_GUILD_ID` preenchido, o comando é registrado nesse servidor. Para distribuir a aplicação, remova essa variável e registre globalmente. Caso tenha usado o registro de desenvolvimento, remova o comando daquele escopo antes de usar o global no mesmo servidor para evitar duplicidade.

## Configuração pelo cliente

1. Abra `/ajuda` dentro do servidor.
2. Entre em **Administração** com uma conta que tenha **Gerenciar servidor**.
3. Escolha **Somente /ajuda**, **Somente prefixo** ou **Barra e prefixo**.
4. Use **Alterar prefixo** para definir, por exemplo, `!`, `?` ou `nimbo!`.

O prefixo aceita até 12 caracteres e passa por validação antes de ser salvo. O Nimbo inicia com `/ajuda` habilitado e `!` como prefixo preparado para ativação. As configurações pertencem ao servidor, permitindo preferências diferentes em cada comunidade.

No modo **Somente prefixo**, uma chamada a `/ajuda` informa o prefixo correto. Administradores recebem também um botão para configurar o acesso. Quando `ENABLE_PREFIX_COMMANDS=false`, a central oferece acesso por barra, inclusive para servidores com uma preferência de prefixo salva anteriormente.

O painel inicial de um comando por mensagem fica no canal. O primeiro clique do usuário que abriu esse painel inicia uma resposta privada. Cada painel identifica seu usuário, e a permissão administrativa é conferida em cada ação, incluindo o envio do formulário.

## Modelo de dados

O modelo segue 1FN, 2FN e 3FN. `guilds` armazena a identidade do servidor. `guild_command_settings` armazena uma configuração de acesso por servidor, relacionada por chave primária e estrangeira `guild_id`. Os atributos dependem da chave da sua tabela. Os IDs do Discord são armazenados como texto.

O banco de desenvolvimento fica em `data/nimbo.db`, fora do versionamento. Para evoluir o modelo, altere `prisma/schema.prisma` e gere uma migração.

```powershell
npm.cmd run db:migrate -- --name descricao_da_alteracao
```

O destino previsto é MySQL. A mudança envolve revisar os mapeamentos dos tipos, configurar o provedor e o driver do MySQL, gerar o cliente e iniciar um histórico de migrações específico para esse banco. Se os registros de desenvolvimento precisarem ser preservados, a transferência será feita por exportação e importação com validação. A documentação do [Prisma Migrate](https://www.prisma.io/docs/orm/v7/prisma-migrate/understanding-prisma-migrate/limitations-and-known-issues) descreve a troca de provedor.

## Verificação e execução compilada

```powershell
npm.cmd run check
npm.cmd run build
npm.cmd start
```

Os testes exercitam migrações reais em um banco temporário, persistência, isolamento entre servidores, concorrência, chaves estrangeiras, interpretação de prefixos e autorização das interações. Para validar a apresentação e o comportamento conectado ao Discord, use uma aplicação de desenvolvimento com as credenciais no `.env`.
