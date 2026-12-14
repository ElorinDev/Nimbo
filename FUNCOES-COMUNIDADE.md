# Funções da comunidade

## Comandos por plano

Em **Administração → Planos → Comandos**, selecione o plano, filtre as categorias e salve os comandos liberados. A consulta exige acesso à cobrança e a edição também exige permissão para editar planos. A configuração é independente para Free, Plus, Pro e outros planos cadastrados. O histórico registra cada alteração. A lista de sugestões do Discord é compartilhada no escopo do registro e pode mostrar comandos bloqueados. A central `/ajuda` lista os comandos liberados pelo plano e continua acessível.

O bloqueio controla os atalhos de barra e prefixo. Para desligar o recurso também nos painéis e automações, use **Planos → Planos e cobrança → Configurar plano**. A liberação de um comando respeita as funções e limites do plano, a configuração da comunidade e as permissões do membro e do bot. Os painéis publicados continuam operando conforme as regras do servidor.

| Categoria | Comandos | Uso |
| --- | --- | --- |
| Moderação | `/ban`, `/kick`, `/mute`, `/limpar` | Informe o membro e o motivo. Para silenciar, indique também a duração em minutos. A limpeza recebe o número de mensagens recentes. São exigidas a função ativa e a permissão nativa da ação. |
| Economia | `/saldo`, `/daily`, `/loja`, `/comprar` | Ative a carteira e configure as recompensas ou os itens. A seleção em Comprar confirma a compra com moedas virtuais. |
| Experiência | `/rank`, `/nivel`, `/ranking` | Posição pessoal, cartão de nível e dez líderes. Ative o ranking ou o cartão e configure o ganho de XP. |
| Atendimento | `/ticket`, `/fechar`, `/assumir` | Abra o formulário no canal de atendimento. Encerre ou assuma no tópico do chamado. Assumir exige Gerenciar tópicos e a função correspondente. |
| Participação | `/sorteio`, `/enquete` | Administradores podem criar um evento no canal de texto com título e duração de pelo menos dois minutos. O agendador publica os botões no próximo ciclo. |
| Informações | `/servidor`, `/usuario`, `/avatar` | Exiba informações da comunidade ou de um membro. Sem indicar membro, consulte o próprio perfil. |
| Administração | `/configurar`, `/backup`, `/restaurar` | Gerenciar servidor abre a configuração. Administrador permite salvar e restaurar regras da comunidade, com seleção e confirmação da cópia. O banco da instalação é independente. |

No modo de prefixo, o botão do convite vale por dois minutos e somente o autor pode usá-lo. A mensagem digitada pelo usuário fica no canal. Prefira a barra para motivos sensíveis. Exemplos com prefixo `!` incluem `!saldo`, `!mute @membro 5 motivo`, `!enquete 60 Vamos jogar?` e `!sorteio 60 1 Prêmio`. Os números do sorteio representam minutos e ganhadores. Um comando personalizado anterior com o mesmo nome mantém prioridade quando a mensagem corresponde exatamente ao gatilho. Novos cadastros devem usar nomes livres.

## Configurar um servidor

1. A equipe com permissão para editar planos define os recursos e cotas em **Administração → Planos → Planos e cobrança → Configurar plano**. Pesquise pelo nome ou escolha uma categoria. O valor zero indica quantidade ilimitada apenas nos campos que explicam essa opção. Para bloquear uma função, desmarque-a. As cotas pertencem ao servidor, exceto quando a unidade indica membro, ação, arquivo ou evento.
2. O administrador do servidor entra pelo Discord em **Clientes → Configurações → Funções da comunidade → Gerenciar**. Selecione uma categoria e uma função. Confira a prévia e adicione a regra. Para trocar uma regra, desative a anterior e cadastre a nova. O portal registra as alterações em Atividades. A permissão de administração global do Nimbo não substitui o acesso ao servidor.
3. No Discord, abra `/ajuda` e clique em **Funções da comunidade**. A central privada mostra ações permitidas. Painéis de cargos, verificação, tickets, enquetes e sorteios usam botões no canal configurado. Mensagens publicadas anteriormente podem permanecer no canal depois da desativação. O bot verifica novamente o painel e o plano ao receber uma interação.
4. Configure os recursos principais antes dos complementos. Exemplos incluem boas-vindas para o cartão, verificação para a frase de aceite, proteção contra raids para a pausa, XP para os níveis, moeda virtual para a loja e tickets para formulários. Para o formulário, use o mesmo nome da categoria. A prioridade do suporte identifica os chamados do portal associados a um servidor e não constitui garantia de prazo.
5. As datas enviadas pelo formulário seguem o fuso do navegador. O dia de recompensas, o atendimento e os relatórios usam UTC−3. Os agendamentos são avaliados a cada minuto, sujeitos à disponibilidade do serviço e do Discord. A validação das fontes externas ocorre em intervalos de cinco minutos. A primeira consulta cria a referência para os próximos avisos.

## Permissões, limites e privacidade

- Autorize o bot a ver e enviar mensagens nos canais escolhidos. Conceda as permissões adicionais somente para as ações em uso, como anexar arquivos, inserir links, gerenciar cargos ou mensagens e criar e gerenciar [tópicos privados do Discord](https://docs.discord.com/developers/topics/threads). Configure a visibilidade dos canais e dos cargos de acesso. A verificação libera um cargo e não muda as permissões de canais existentes.
- Para entrada, saída e atribuição de cargos na entrada, habilite o Server Members Intent no aplicativo Discord antes de definir `ENABLE_MEMBER_EVENTS=true`. Esse recurso começa desligado. Para filtros de texto, respostas automáticas e leitura do conteúdo de conversas, habilite Message Content Intent e mantenha `ENABLE_PREFIX_COMMANDS=true` na instalação. O modo de comando escolhido pelo servidor continua independente.
- Os cargos concedidos precisam ser editáveis pelo bot e sem privilégios de gestão. Moderação exige as permissões nativas e respeita a hierarquia. Limpeza agendada apaga mensagens. Selecione um canal de testes antes de configurar uma rotina. Cargos temporários e banimentos com prazo mantêm tarefas de encerramento mesmo após a perda do plano.
- O chamado do Discord é independente do suporte do Nimbo. A equipe com Gerenciar tópicos pode acessar conversas privadas. Informe os membros sobre o registro do pedido inicial e a gravação de mensagens quando a transcrição ou o atendimento web estiverem ativos. Os prazos de histórico controlam a consulta. Reduzir o período não exclui os dados. Os indicadores de mensagens e voz registram contagens por hora. A economia usa somente moedas virtuais sem conversão para dinheiro real.
- Quando o plano deixa de incluir uma função ou reduz uma cota, as regras excedentes ficam pausadas. A renovação pode reativar as regras válidas. A desativação explícita de uma regra pelo cliente é preservada. A indicação de quantidade ilimitada remove a cota comercial. Permissões, tamanhos de mensagens, paginação, intervalos e limites dos provedores continuam valendo.

## Integrações

- Para [YouTube](https://developers.google.com/youtube/v3/guides/push_notifications), informe o ID do canal iniciado por UC. Para [Twitch](https://dev.twitch.tv/docs/api/reference/streams), informe o login do canal e configure `TWITCH_CLIENT_ID` e `TWITCH_CLIENT_SECRET` no ambiente privado da instalação. Para RSS, o operador cadastra em `NIMBO_RSS_FEEDS` URLs HTTPS públicas e confiáveis, separadas por vírgula, sem credenciais, consultas ou redirecionamentos. Não cadastre endereços de redes internas.
- A API e o webhook geram chaves independentes, exibidas uma única vez. Use o cabeçalho `Authorization` no esquema Bearer em `/api/integrations/community`. GET retorna indicadores agregados. POST envia o texto do campo JSON `message`, de até 1.400 caracteres, ao canal definido. Para revogar uma chave, desative a regra. Nunca a inclua em uma URL, mensagem pública ou arquivo de configuração versionado.

## Dados e recuperação

As duas migrações mantêm os registros anteriores e usam os mesmos relacionamentos. Cada coluna contém um único valor. O vínculo plano–função define a cota, separada do preço. O conjunto pertence ao servidor e cada regra referencia uma função. O estado de execução e o resumo criptográfico da chave ficam separados da configuração. Votos e resultados usam a combinação de regra e membro. Lançamentos referenciam o produto adquirido. O saldo e o nível são calculados a partir dos lançamentos. Cada mensagem referencia seu ticket e cada indicador depende do servidor, da hora e da métrica.

Há até sete cópias manuais e sete diárias por servidor. A restauração valida o plano, os canais e os cargos dentro da operação. Substitui regras permanentes e pode republicar painéis. Exclui das cópias credenciais, publicações de envio único, enquetes e sorteios. O backup operacional do banco continua independente e inclui os históricos.

## Catálogo inicial da versão 0.12.0

As tabelas mostram a configuração inicial. Alterações feitas na Administração prevalecem. O comando de ajuda, o portal e a consulta do servidor permanecem disponíveis. O prefixo e as exportações de atividades continuam no grupo Geral.

### Moderação

| Função | Free | Plus | Pro |
|---|---|---|---|
| Antispam por repetição | — | Sim | Sim |
| Filtro por cargo (regras) | — | 15 | Sem limite |
| Pausa após raid | — | Sim | Sim |
| Janela de detecção | — | — | Sim |
| Idade mínima para verificação | — | Sim | Sim |
| Confirmação personalizada | — | — | Sim |
| Advertências | Sim | Sim | Sim |
| Banimento | Sim | Sim | Sim |
| Expulsão | Sim | Sim | Sim |
| Silenciamento | Sim | Sim | Sim |
| Limpeza (mensagens por ação) | 25 | 75 | 100 |
| Histórico de moderação (dias) | 7 | 90 | 365 |
| Banimento temporário | — | Sim | Sim |
| Punições automáticas (advertências) | — | 3 | 10 |
| Antispam | Sim | Sim | Sim |
| Proteção contra raids | Sim | Sim | Sim |
| Filtro de palavras (termos) | 20 | 200 | Sem limite |
| Bloqueio de convites | Sim | Sim | Sim |
| Regras por canal (regras) | 3 | 15 | Sem limite |
| Verificação de membros | Sim | Sim | Sim |
| Contas recentes | — | Sim | Sim |
| Registro de eventos | Sim | Sim | Sim |
| Limpeza programada | — | Sim | Sim |

### Comunidade

| Função | Free | Plus | Pro |
|---|---|---|---|
| Boas-vindas | Sim | Sim | Sim |
| Despedidas | Sim | Sim | Sim |
| Cartão de boas-vindas | Sim | Sim | Sim |
| Tema dos cartões | — | Sim | Sim |
| Boas-vindas por mensagem privada | — | Sim | Sim |
| Cargos automáticos (cargos) | 1 | 5 | Sem limite |
| Cargos por botão (painéis) | 1 | 5 | Sem limite |
| Cargos condicionais (condições) | — | 5 | Sem limite |
| Cargos temporários (cargos) | — | 5 | Sem limite |
| Contador de membros (contadores) | 1 | 5 | Sem limite |
| Aniversários | Sim | Sim | Sim |
| Mensagem de aniversário | — | Sim | Sim |
| Apelido do bot | Sim | Sim | Sim |
| Permissões por cargo (cargos) | — | — | Sem limite |

### Atendimento no Discord

| Função | Free | Plus | Pro |
|---|---|---|---|
| Transcrição detalhada | — | Sim | Sim |
| Tempo de atendimento | — | — | Sim |
| Painéis de tickets (painéis) | 1 | 5 | Sem limite |
| Categorias de atendimento (categorias) | 3 | 15 | Sem limite |
| Tickets simultâneos (tickets) | 5 | 30 | Sem limite |
| Histórico de tickets (dias) | 7 | 90 | 365 |
| Transcrição | Sim | Sim | Sim |
| Assumir atendimento | Sim | Sim | Sim |
| Transferir atendimento | — | Sim | Sim |
| Avaliação de atendimento | — | Sim | Sim |
| Formulários (formulários) | — | 5 | Sem limite |
| Horário de atendimento | — | Sim | Sim |
| Relatórios de atendentes | — | Sim | Sim |
| Atendimento pelo portal | — | — | Sim |
| Prazo de atendimento | — | — | Sim |

### XP e engajamento

| Função | Free | Plus | Pro |
|---|---|---|---|
| XP por mensagens | Sim | Sim | Sim |
| XP por voz | — | Sim | Sim |
| Ranking geral | Sim | Sim | Sim |
| Ranking semanal e mensal | — | Sim | Sim |
| Cartão de nível | Sim | Sim | Sim |
| Cargos por nível (cargos) | 3 | 15 | Sem limite |
| Multiplicador de XP (multiplicadores) | — | 5 | Sem limite |
| Evento de XP em dobro | — | Sim | Sim |
| Temporadas (temporadas) | — | — | 10 |
| Reputação | Sim | Sim | Sim |
| Conquistas (conquistas) | — | 10 | Sem limite |
| Ranking no portal | — | Sim | Sim |
| Minijogos | Sim | Sim | Sim |
| Campeonato | — | Sim | Sim |

### Economia virtual

| Função | Free | Plus | Pro |
|---|---|---|---|
| Consulta de economia | Sim | Sim | Sim |
| Moeda virtual | Sim | Sim | Sim |
| Recompensa diária | Sim | Sim | Sim |
| Transferências | Sim | Sim | Sim |
| Loja (itens) | 5 | 30 | Sem limite |
| Inventário | Sim | Sim | Sim |
| Nome da moeda | — | Sim | Sim |
| Compra de cargos (cargos) | — | 10 | Sem limite |
| Moedas por atividade | — | Sim | Sim |
| Missão diária | — | Sim | Sim |
| Missão personalizada (missões) | — | — | Sem limite |
| Gestão de saldos | — | Sim | Sim |

### Participação

| Função | Free | Plus | Pro |
|---|---|---|---|
| Sorteios (sorteios) | 1 | 5 | Sem limite |
| Ganhadores por sorteio (ganhadores) | 1 | 10 | 100 |
| Requisito de participação | — | Sim | Sim |
| Participação extra | — | Sim | Sim |
| Sorteios agendados | — | Sim | Sim |
| Enquetes (enquetes) | 1 | 5 | Sem limite |
| Enquetes agendadas | — | Sim | Sim |
| Sugestões | Sim | Sim | Sim |
| Aprovação de sugestões | — | Sim | Sim |
| Relatórios de participação | — | — | Sim |

### Automação e utilidades

| Função | Free | Plus | Pro |
|---|---|---|---|
| Comandos personalizados (comandos) | 5 | 30 | Sem limite |
| Respostas automáticas (respostas) | 5 | 30 | Sem limite |
| Mensagens agendadas (mensagens) | 2 | 15 | Sem limite |
| Mensagens recorrentes (mensagens) | — | 15 | Sem limite |
| Criador de embeds (cartões) | 1 | 10 | Sem limite |
| Remover marca | — | Sim | Sim |
| Automações condicionais (regras) | — | 10 | Sem limite |
| Webhook de entrada (webhooks) | — | — | 3 |
| API de integração | — | — | Sim |
| Perfil e avatar | Sim | Sim | Sim |
| Calculadora | Sim | Sim | Sim |
| Lembretes pessoais (lembretes por membro) | 3 | 15 | 50 |
| Conversão de horário | Sim | Sim | Sim |
| Status e latência | Sim | Sim | Sim |

### Notificações

| Função | Free | Plus | Pro |
|---|---|---|---|
| YouTube (canais) | 1 | 5 | 20 |
| Twitch (canais) | 1 | 5 | 20 |
| Feeds RSS (feeds) | — | 5 | 20 |
| Mensagem de notificação | — | Sim | Sim |
| Menção de cargo | — | Sim | Sim |
| Filtro de conteúdo | — | — | Sim |

### Relatórios e configurações

| Função | Free | Plus | Pro |
|---|---|---|---|
| Prioridade do suporte Nimbo (nível de prioridade) | 1 | 2 | 3 |
| Crescimento da comunidade | Sim | Sim | Sim |
| Estatísticas de mensagens (dias) | 7 | 90 | 365 |
| Estatísticas de voz (dias) | — | 90 | 365 |
| Horários de pico | — | Sim | Sim |
| Relatórios mensais | — | Sim | Sim |
| Relatório em PDF | — | — | Sim |
| Backup de configurações | Sim | Sim | Sim |
| Backup automático | — | Sim | Sim |
| Modelos de configuração (modelos) | — | 3 | Sem limite |
