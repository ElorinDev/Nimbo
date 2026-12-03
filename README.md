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

Na página inicial, escolha **Administração** ou **Sou cliente**. Os acessos são independentes em [Administração](http://localhost:3000/administracao) e [Área do cliente](http://localhost:3000/clientes), com cookies separados e validação do papel pela API. No primeiro acesso à Administração, crie seu nome, email e senha. A criação inicial é permitida a partir do computador que executa o Nimbo. O login utiliza contas locais com email e senha.

## Administração e clientes

- **Visão geral** apresenta o estado real do bot, os servidores disponíveis e a atividade recente.
- **Clientes** permite cadastrar contas, editar seus dados, redefinir a senha, suspender o acesso e escolher seus servidores.
- **Servidores** apresenta as comunidades conectadas ao bot e as configurações de cada uma.
- **Configurações** permite escolher `/ajuda`, um prefixo personalizado ou ambos.
- **Atividade** apresenta os 50 registros mais recentes disponíveis para a conta.
- **Minha conta** permite atualizar os dados e alterar a senha com confirmação da senha atual.

Um cliente recebe a conta criada pela administração e acessa os servidores atribuídos a ela. As permissões são verificadas pela API em cada operação. A suspensão da conta e a redefinição da senha revogam suas sessões.

## Planos e cobrança por servidor

Em **Planos e cobrança**, a administração cria planos premium, edita nome, descrição, recursos, valor em reais e periodicidade (1, 3, 6 ou 12 meses). Pode retirar um plano de novas vendas. O Free permanece disponível. O catálogo inicial inclui `/ajuda`, consulta do servidor, portal e prefixo personalizado no Free. O Premium inclui também exportação de até 1.000 eventos do servidor em JSON. Os recursos selecionáveis correspondem a funções implementadas. Novas funções precisam ser desenvolvidas antes de entrar no catálogo.

O preço inicial do Premium é **R$ 0,01 por mês para teste**. O Mercado Pago pode recusar esse valor por seus limites. Ajuste-o na administração conforme o resultado da homologação. Valores são armazenados em centavos, em BRL. Cada alteração cria uma versão do preço e preserva o valor e período contratados pelas assinaturas anteriores. Alterações de recursos do plano afetam seus assinantes atuais.

O cliente escolhe um dos servidores vinculados, confere o plano e aceita a recorrência antes de seguir para o checkout hospedado do Mercado Pago. O Nimbo não recebe dados de cartão. Uma tentativa é registrada imediatamente na administração. A autorização da recorrência e o pagamento são estados distintos. O acesso Premium depende de uma fatura paga, consultada na API autenticada do Mercado Pago, com valor e moeda correspondentes ao contrato. O retorno do navegador nunca ativa o plano.

### Configurar o Mercado Pago

1. Configure uma aplicação e as credenciais no painel do Mercado Pago, seguindo a [documentação de assinaturas](https://www.mercadopago.com.br/developers/pt/docs/subscriptions/integration-configuration/subscription-no-associated-plan/pending-payments).
2. Publique o servidor em um endereço HTTPS e defina `PUBLIC_ORIGIN=https://seu-dominio`. Acesso local em HTTP continua atendendo o portal Free, mas deixa o checkout indisponível.
3. Defina `MERCADO_PAGO_ACCESS_TOKEN` e `MERCADO_PAGO_WEBHOOK_SECRET` no ambiente do servidor. Use contas de teste compatíveis com o fluxo de assinaturas na homologação. Não envie credenciais pelo chat nem as coloque no Git ou no navegador.
4. Em Webhooks da aplicação Mercado Pago, cadastre `https://seu-dominio/api/webhooks/mercado-pago` e os tópicos `subscription_preapproval`, `subscription_authorized_payment` e `payment`. Use a assinatura secreta fornecida nessa configuração.
5. Reinicie o Nimbo, realize uma assinatura com uma conta compradora de teste e confira a fatura e a liberação na administração e no cliente. Confirme também uma renovação, um cancelamento e um reembolso antes de habilitar vendas.

O endpoint verifica HMAC SHA-256 conforme a [documentação de Webhooks](https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-orders/resources/notifications/webhooks), exige correspondência entre o ID assinado na query `data.id` e o corpo e consulta os recursos no provedor. IDs únicos de fatura e pagamento, controle de versões e uma reserva atômica por servidor evitam duplicação e regressão por notificações antigas. O serviço também consulta até 20 assinaturas por minuto e oferece **Atualizar cobrança** para recuperação.

As cobranças seguintes são executadas pelo Mercado Pago após a autorização do cliente. Sem pagamento de uma nova parcela, o acesso volta ao Free ao vencer o período já pago. Cancelar recorrência interrompe cobranças futuras e preserva o período pago. Reembolso ou contestação removem a liberação referente àquela fatura. O cancelamento pode ser solicitado pelo responsável que contratou ou pela administração.

Falhas ambíguas ao criar uma assinatura mantêm a reserva do servidor até a conciliação pelo identificador externo. Isso evita repetir a criação quando o provedor recebeu a solicitação mas a resposta se perdeu. Se a tentativa continuar sem resposta, consulte a aplicação Mercado Pago e os registros antes de qualquer intervenção manual. A interface mostra até 200 assinaturas e faturas recentes. O histórico completo permanece no banco.

Os testes automatizados usam um provedor simulado e SQLite temporário. A homologação real no Mercado Pago exige credenciais e um endereço público, ainda não configurados neste projeto.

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

| Variável                      | Uso                                                                       |
| ----------------------------- | ------------------------------------------------------------------------- |
| `DATABASE_URL`                | Arquivo SQLite, com padrão `file:./data/nimbo.db`.                        |
| `PORT`                        | Porta do portal, com padrão `3000`.                                       |
| `HOST`                        | Interface de rede, com padrão local `127.0.0.1`.                          |
| `PUBLIC_ORIGIN`               | Endereço usado para acessar o portal, com padrão `http://localhost:3000`. |
| `DISCORD_TOKEN`               | Token do bot, utilizado pelo servidor.                                    |
| `DISCORD_APPLICATION_ID`      | ID público da aplicação Discord.                                          |
| `DISCORD_GUILD_ID`            | Servidor opcional para registro de desenvolvimento.                       |
| `ENABLE_PREFIX_COMMANDS`      | Habilita comandos por mensagem quando definido como `true`.               |
| `MERCADO_PAGO_ACCESS_TOKEN`   | Credencial privada da API de pagamentos, utilizada apenas no servidor.    |
| `MERCADO_PAGO_WEBHOOK_SECRET` | Segredo para validar a autenticidade das notificações.                    |

O `.env` e os arquivos de banco ficam fora do Git. As senhas são derivadas com scrypt e salt individual. As sessões usam cookies HttpOnly e SameSite, com tokens aleatórios armazenados como hash no banco. A API verifica origem e host, limita tentativas de autenticação e registra as alterações do portal.

Para uso em outro endereço, ajuste `HOST`, `PORT` e `PUBLIC_ORIGIN`. Em uma instalação com HTTPS, o endereço público HTTPS habilita cookies Secure.

## Banco normalizado

O modelo segue 1FN, 2FN e 3FN, com chaves primárias, estrangeiras e uma tabela de relacionamento para os vínculos de clientes.

| Tabela                   | Responsabilidade                                                    |
| ------------------------ | ------------------------------------------------------------------- |
| `guilds`                 | Identidade dos servidores Discord.                                  |
| `guild_command_settings` | Forma de acesso e prefixo de cada servidor.                         |
| `users`                  | Identidade, papel e estado das contas do portal.                    |
| `password_credentials`   | Credencial de senha relacionada à conta.                            |
| `web_sessions`           | Sessões e seus prazos de validade.                                  |
| `guild_assignments`      | Relação entre clientes e servidores.                                |
| `audit_events`           | Histórico de operações do portal.                                   |
| `features`               | Catálogo de recursos implementados.                                 |
| `plans`                  | Identidade e disponibilidade dos planos.                            |
| `plan_features`          | Recursos incluídos em cada plano.                                   |
| `plan_prices`            | Versões imutáveis de valor e periodicidade.                         |
| `subscriptions`          | Contratos por servidor, responsável e versão do preço.              |
| `subscription_leases`    | Reserva de uma assinatura em andamento por servidor.                |
| `billing_invoices`       | Faturas, pagamentos e períodos de acesso confirmados pelo provedor. |
| `billing_webhooks`       | Recibos de notificações processadas, para idempotência.             |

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
