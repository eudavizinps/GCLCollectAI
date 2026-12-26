# Estado do build — 01/11/2026

## Pix: retorno do provedor, liquidação e conciliação (etapa 7B) — 26/12/2026

O provedor continua simulado. Admin ou supervisor envia o retorno de um Pix (no acordo, "Retorno do provedor (simulado)"): recebimento ou estorno, valor e um identificador de evento. Nada sai do ambiente e não há webhook assinado.

Liquidação: se o Pix está aguardando pagamento, o valor é igual ao do instrumento, cabe no que a parcela ainda deve e o acordo está ativo, o sistema registra o pagamento (origem "Pix simulado") e o confirma pelo mesmo caminho do pagamento interno; saldo e parcela mudam uma vez e a alocação por parcela é a de sempre. O Pix passa a "Pago e conciliado".

Vai para revisão, sem mexer em saldo: valor diferente do instrumento (inclui pagamento parcial), Pix cancelado ou expirado, vínculo não encontrado (referência desconhecida ou de outro cliente da organização), Pix já liquidado, estorno que não bate com o que foi pago. O evento guarda o valor original e notifica; admin ou supervisor aceita (liquida ou estorna com o valor recebido) ou rejeita, com justificativa, e tudo é auditado. Impedimentos duros (Pix já pago, acordo inativo, valor acima do devido, sem vínculo) não podem ser aceitos, só rejeitados.

Evento repetido (mesmo identificador) não altera nada e responde "repetido". Estorno de Pix conciliado reverte o pagamento pelo caminho do estorno existente e o Pix fica "Estornado"; só estorno total.

Onde ver: acordo (simulador e lista com "conciliado: Parcela X, R$ ..."), Pagamentos > Pix (revisão de eventos) e a origem do pagamento no detalhe, na ficha e na linha do tempo.

Passaram 92 testes do backend (10 em instrumentos, 5 novos nesta etapa) e `npm run build`. Conferida no Edge como admin: valor divergente em revisão, mesmo evento repetido ignorado, valor correto liquidando e saldo atualizando na tela, estorno devolvendo saldo e acordo ativo.

Não verificado no navegador: botões Aceitar/Rejeitar da revisão (usam janela de justificativa). Fica para provedor real: retorno assinado, expiração gravada por rotina, estorno parcial.

## Instrumento de cobrança Pix, modelo e consulta (etapa 7A) — 26/12/2026

No acordo ativo, "Cobrança por Pix (simulado)" gera um instrumento vinculado a uma parcela: valor em aberto da parcela naquele momento, vencimento, expiração (3 dias depois do vencimento, ou de hoje se já venceu), referência externa fictícia, texto "copia e cola" fictício (`PIX-SIMULADO-...`, não é código de pagamento real), origem `simulado`, situação e última atualização. Situações: aguardando pagamento, expirado e cancelado; a expiração é lida da data, sem rotina que a grave. Uma parcela só tem um Pix aguardando pagamento por vez; cancelar libera gerar outro. Parcela paga e acordo inativo não geram.

Gerar ou cancelar não altera saldo do acordo, parcela, títulos nem pagamentos (conferido por teste). Não existe liquidação nem conciliação: um pagamento continua entrando só pelo lançamento interno, agora identificado como tal na linha do tempo, na tabela de pagamentos da ficha e no detalhe do pagamento.

Onde ver: no acordo (gerar, listar, cancelar), na aba Acordos da ficha (somente leitura) e em Pagamentos > "Instrumentos de cobrança", com filtros por cliente (nome), contrato (número) e situação. Operador só vê e gera nas carteiras da sua equipe; cada geração e cancelamento gera auditoria.

Passaram 87 testes do backend (5 novos) e `npm run build`. Conferida no Edge como admin: gerar, ver na lista, consulta por situação, aba da ficha e cancelar.

Fica para a etapa 7B: retorno do provedor, liquidação validada que altera o saldo uma vez, divergência de valor, pagamento parcial, estorno, notificação duplicada e vínculo não encontrado.

## Mensagens por e-mail com provedor simulado (etapa 6A) — 26/12/2026

Na ficha do cliente, aba Mensagens: cria rascunho de e-mail para um e-mail cadastrado do cliente (contrato opcional; texto livre ou modelo "Primeiro contato"/"Lembrete", que grava a chave e a versão do modelo e preenche nome e saldo em aberto). O rascunho é editável; também após uma falha, para corrigir endereço ou texto antes de nova tentativa.

Estados e quem os prova: rascunho e tentativa de envio são registrados pela aplicação; aceita pelo provedor, entregue, falha e resposta do cliente dependem do provedor, e a linha do tempo marca cada evento como "registrado pela aplicação" ou "depende de confirmação do provedor". O provedor é simulado: aceita qualquer endereço, menos o domínio de teste `@falha.example`, que recusa. Entrega, falha posterior e resposta são acionadas à mão por admin ou supervisor nos botões "Demonstração". Nada sai do ambiente.

Regras: contato bloqueado ou inativo impede a tentativa, mesmo que tenha sido bloqueado depois do rascunho; o mesmo evento do provedor repetido (mesmo identificador ou mesmo estado na tentativa) não gera evento novo; evento fora de ordem é recusado; nova tentativa após falha mantém todo o histórico, numerado por tentativa. "Abrir no aplicativo de e-mail" é só um link e não registra envio. Cada ação gera auditoria; o operador só mexe em clientes da sua carteira.

Passaram 82 testes do backend (6 novos) e `npm run build`. Conferida no Edge como admin: rascunho por modelo, envio, entrega, resposta e linha do tempo da ficha.

Fora desta entrega: provedor real, webhook assinado, anexos, modelo de proposta (só uma simulação válida pode dar valores ao texto) e envio em lote.

## Campanhas de negociação — 26/12/2026

O admin cria campanhas (menu Financeiro > Campanhas) com credor (ou todos), vigência, faixa de atraso, precedência e as condições que substituem as do credor: multa, juros, honorários, tetos de desconto por componente, entrada mínima, máximo de parcelas e parcela mínima. Os limites são os mesmos da regra do credor. A campanha nasce inativa; supervisor consulta e compara, só o admin altera.

Como vale: a campanha ativa cuja vigência (lida hoje), credor e faixa de atraso (lida na data do cálculo) servem ao título substitui a regra do credor naquele título. Se mais de uma serve, vence a de maior precedência; em empate, a de credor específico e depois a mais recente. A tela mostra a campanha aplicada, a versão e por que ela venceu, na lista de limites e no detalhe da proposta. Em propostas com vários títulos continua valendo o limite mais apertado entre eles.

Versão: mudar condições, vigência, credor, faixa, precedência ou o público gera versão nova; só o nome não. Cada proposta grava a campanha, a versão, as condições e a explicação usadas no cálculo; alterar a campanha depois não muda a proposta nem o acordo já feitos (o aceite usa os valores gravados). Uma contraproposta recalcula com as campanhas de hoje.

Comparação: com o mesmo cliente e os mesmos títulos, a tela mostra duas políticas lado a lado (regra do credor ou qualquer campanha, mesmo inativa): valor atualizado, limites e, por título, se a campanha vale ou por que não. Não grava nada.

Passaram 76 testes do backend (7 novos) e `npm run build`. Conferida no Edge como admin: criar, ativar, comparar e ver a campanha aplicada na nova negociação.

## Régua: execução, versão e histórico — 26/12/2026

Admin e supervisor salvam a pesquisa atual como regra "marcar como prioridade", com nome, janela de horário (Brasília), responsável e versão. Editar condições, janela ou responsável gera uma versão nova; mudar só o nome não. A regra pode ser pausada e retomada: pausada, não executa.

A execução é manual ("Executar agora"). Ela refaz a busca no momento da ação e reavalia cada cliente dentro da gravação: quem foi suspenso, finalizado, marcado como não ligar, quitado ou ficou sem equipe entre a prévia e a execução sai da regra. Cada execução grava a versão, as condições usadas e, por cliente, o resultado: aplicada, já era prioridade, repetida no período, fora da regra (com o motivo) ou falhou (por exemplo, cliente com 10 marcadores). Repetir a execução no mesmo dia não aplica de novo ao mesmo cliente. Cada marcação gera auditoria.

Não há agendador: a regra não roda sozinha, e "interromper execuções futuras" significa pausar. Período de repetição = dia. Janela não atravessa a meia-noite. Não há exclusão de regra nem ação além de marcar prioridade.

Passaram 69 testes do backend (5 novos) e `npm run build`. Conferida no Edge como admin: salvar, executar, repetir (3 aplicadas, depois 3 repetidas), histórico e pausa.

## Régua: prévia de regra de fila — 18/12/2026

Na pesquisa de clientes, admin e supervisor simulam a regra "marcar como prioridade" sobre os filtros aplicados: quantos entrariam, quantos já são prioridade, exclusões por motivo (suspenso, finalizado, não ligar, sem saldo, carteira sem equipe) e exemplos. A prévia não grava nada. Execução, janela, responsável e histórico vieram em 26/12/2026; ficam para depois mensagens (etapa 6) e meios de pagamento (etapa 7).

Passaram 64 testes do backend e `npm run build`. Conferida no Edge como admin; operador recebe 403.

## Transições do acordo — 17/12/2026

Testes de confirmação repetida, quebra com dois títulos, estorno depois da quebra e recusa sem gravar nada. Correção: estornar um pagamento de acordo quebrado não o reativa mais; os títulos voltam ao saldo original menos o que segue pago, e o estorno é recusado se o título já estiver em outro acordo.

## Política financeira por título — 17/12/2026

- Nenhuma parcela fica abaixo do piso: os centavos que sobram vão para as primeiras.
- A simulação grava, por título, encargos, desconto e valor no acordo, além das regras usadas; o aceite usa essa composição.
- Acordos novos abatem primeiro o vencimento mais antigo.
- O credor pode definir vencimento no mesmo dia do mês; sem definição, continua a cada 30 dias. Com vários credores, vale só se todos definirem.
- O aceite recusa proposta com 1º vencimento passado ou com título alterado desde a simulação.
- Acordos já criados não são recalculados. Proposta anterior a esta mudança é rateada pelo valor atualizado de cada título.

Passaram 57 testes do backend e `npm run build`. A tela de simulação foi conferida no Edge; aceite e pagamento, só por teste automatizado.

## Assistente com dados verificáveis — 17/12/2026

O resumo do cliente separa em atraso, a vencer, contestado e quitado, com data de referência e dados ausentes. A sugestão usa só títulos visíveis e disponíveis, compara até duas condições do simulador oficial e explica a diferença. Os rascunhos variam por finalidade, só citam valores vindos do simulador e são editáveis antes de copiar. Sem LLM externo; nada é enviado nem gravado além do registro da execução.

Passaram 51 testes do backend e `npm run build`. Os três agentes foram conferidos no Edge como operador; o agente gerencial respondeu 403.

## Simulação a partir da ficha — 17/12/2026

Na aba Contratos / Débitos o operador seleciona os títulos, vê o motivo dos indisponíveis e abre a simulação. A tela mostra os limites do credor antes da primeira tentativa, o cálculo por título (tabela no desktop, detalhe expansível no celular) e compara duas condições. Voltar reabre a ficha na aba e na seleção; a pesquisa mantém filtros, página e ordenação; o atendimento em andamento não se perde. A posição de rolagem da pesquisa não é guardada.

Passaram 47 testes do backend e `npm run build`. O fluxo foi conferido no Edge como operador, sem gravar negociação.

## Seleção de títulos e conciliação de promessas — 17/12/2026

A nova negociação consulta os títulos do cliente e revalida a reserva dentro da criação atômica. A apuração de promessas por valor alimenta a pesquisa, a fila, a agenda, a ficha e o painel individual. A memória de conciliação é calculada na leitura, inclusive para registros anteriores. Uma promessa feita depois que a anterior venceu, sobre os mesmos títulos, substitui a anterior: o pagamento vai para a nova e a antiga fica só no histórico, fora da fila e da agenda.

O build de produção do frontend passou com `npm run build`. A suíte local do backend passou com `python -B -m unittest discover -s tests` (45 testes), cobrindo também duas criações concorrentes, isolamento por empresa e carteira, prazos em Brasília, estorno, pagamento parcial e atribuição ambígua.

No Edge, com API e banco fictício temporários, um operador navegou entre páginas de clientes, pesquisou um cliente além da primeira centena e simulou pela pesquisa de Nova negociação e pelo atalho da ficha. Uma reserva interveniente recusou a gravação e a tela manteve o outro título selecionado. Na mesma base, a promessa vencida de R$ 100 com R$ 1 confirmado exibiu saldo de R$ 99 na ficha, fila e painel. A pesquisa por promessa parcial foi conferida também no navegador. Na API, os filtros de parcial, vencida e cumprida devolveram as contagens esperadas.

## Pesquisa e distribuição — 17/12/2026

A pesquisa ganhou filtros por equipe, operador, retorno agendado, situação da promessa, acordo quebrado, acionado hoje e dias sem acionamento. Os filtros salvos passaram para o servidor, com opção de compartilhar (admin e supervisor); os que estavam no navegador sobem na primeira abertura. A suspensão de cobrança tem motivo e prazo, tira o cliente da fila e vence sozinha. O supervisor distribui os clientes com saldo de uma carteira entre operadores da equipe, vê antes e depois e pode priorizar na fila.

Verificação: `python -m unittest tests.test_distribuicao tests.test_painel_operador tests.test_proposta tests.test_contatos tests.test_regras_credor tests.test_fila tests.test_encargos_quebra` em `backend/` passou (39 testes) e `npm run build` em `frontend/` passou. Conferidos pela API local, inclusive permissões, e no navegador como admin: reativação, prévia da distribuição e migração dos filtros. A demonstração tem um só Operador, então o equilíbrio entre vários foi conferido apenas em teste. Os dados de teste foram restaurados.

## Painel por período e notificações — 17/12/2026

"Meu desempenho" ganhou seletor de período (hoje, ontem, semana, mês, personalizado), gráfico de acordos por hora (um dia) ou por dia, médias por valor e por dia e a lista de agendamentos. O quadro de situação das promessas continua nos últimos 30 dias. As notificações ganharam busca, ordenação e categorias, deduzidas do destino de cada aviso. A comissão não foi feita: falta a regra de cálculo.

Verificação: `python -m unittest tests.test_painel_operador tests.test_proposta tests.test_contatos tests.test_regras_credor tests.test_fila tests.test_encargos_quebra` em `backend/` passou (34 testes) e `npm run build` em `frontend/` passou. Conferidos pela API local e no navegador como Operador. O período personalizado só foi conferido pela API. Os dados de teste foram restaurados.

## Proposta e acordo — 16/12/2026

A proposta ganhou contraproposta (supervisor informa novas condições e o servidor recalcula), cancelamento com motivo, histórico de status com autor e valores, e impressão. O acordo permite ao supervisor alterar o vencimento de uma parcela, mantendo a ordem entre elas. O pagamento pode mirar uma parcela específica. Novas periodicidades: bimestral, trimestral, quadrimestral, semestral e anual. Corrigido o envio do pagamento quando o acordo vinha selecionado pelo link.

Verificação: `python -m unittest tests.test_proposta tests.test_contatos tests.test_regras_credor tests.test_fila tests.test_painel_operador tests.test_encargos_quebra` em `backend/` passou (33 testes) e `npm run build` em `frontend/` passou. Conferidos pela API local, inclusive permissões, e no navegador como admin: contraproposta, histórico, vencimento alterado e pagamento por parcela. A impressão não foi conferida. Os dados de teste foram restaurados.

## Contatos e referências do cliente — 16/12/2026

O cliente passou a ter vários telefones, e-mails e endereços (ativo, é contato, WhatsApp, bloqueado) e referências. Os campos antigos de telefone, e-mail e endereço viraram o contato principal, sem migrar o arquivo de dados. Contato não é apagado, só inativado; o Operador bloqueia, mas não desbloqueia. A ocorrência guarda o telefone usado, e número bloqueado ou inativo não aceita ligação ativa. A busca por telefone considera todos os números.

Verificação: `python -m unittest tests.test_contatos tests.test_regras_credor tests.test_fila tests.test_painel_operador tests.test_encargos_quebra` em `backend/` passou (28 testes) e `npm run build` em `frontend/` passou. Conferidos pela API local e, como Operador, no navegador: contato novo, bloqueio, referência e telefone no atendimento. Os dados de teste foram restaurados.

## Regras por credor, promessas e linha do tempo — 16/12/2026

O credor passou a ter multa, juros, honorários, desconto máximo por componente, entrada mínima, máximo de parcelas, parcela mínima e instruções de pagamento; campo em branco mantém o padrão anterior. A simulação aceita data de cálculo (de hoje até o primeiro vencimento) e desconto por componente, e mostra o cálculo por título. O agente de negociação respeita os mesmos limites.

Promessas e alegações de pagamento podem indicar os títulos; a promessa aparece como em aberto, paga ou quebrada. A alegação nasce "a confirmar", notifica e só admin ou supervisor confirma ou cancela, sem alterar saldo. A ficha ganhou uma linha do tempo única (acionamentos, promessas, alegações, acordos e pagamentos) com busca, filtro e eventos fixados.

Verificação: `python -m unittest tests.test_regras_credor tests.test_fila tests.test_painel_operador tests.test_encargos_quebra` em `backend/` passou (20 testes) e `npm run build` em `frontend/` passou. Conferidos pela API local e no navegador como admin: regra do credor, limites, simulação, promessa, alegação e sua confirmação, fixar e instruções na ficha. Como operador, só pela API. Os dados de teste foram restaurados.

## Atendimento na ficha e fila montada pela API — 16/12/2026

O acionamento passou a ser feito na própria ficha do cliente. A rota `GET /api/v1/queue` monta a fila no servidor, sem o limite anterior de 100 registros, com a ordem: retornos vencidos ou de hoje, promessas quebradas, marcador "prioridade" e maior atraso; quem já foi acionado hoje vai para o fim, salvo quando chega o horário de um retorno. Clientes suspensos, finalizados, com "não ligar" ou sem saldo ficam fora. A ocorrência ganhou `origin` (fila, pesquisa, agendamento) e `direction` (ativo, receptivo). Vindo da fila, o cronômetro começa ao abrir a ficha e o botão finaliza e abre o próximo cliente.

Verificação: `python -m unittest tests.test_fila tests.test_painel_operador tests.test_encargos_quebra` em `backend/` passou (14 testes) e `npm run build` em `frontend/` passou. No navegador, como Operador: ordem da fila, início, validação de promessa sem data, avanço, pular, cancelar, cronômetro mantido ao salvar a classificação e retorno registrado a partir da pesquisa. Os dados de teste foram restaurados.

## Correções: marcadores na pesquisa e histórico da ficha — 13/12/2026

A linha do cliente na pesquisa voltou a mostrar carteira, estágio e marcadores também no desktop (antes só no celular). O histórico de ocorrências da ficha mostra tipo e resultado com nomes legíveis ("Pediu retorno", "Com contato") em vez dos códigos gravados, usando os mesmos rótulos da fila de cobrança.

Verificação: `npm run build` em `frontend/` passou; conferido no navegador na pesquisa e na ficha.

## Ações em lote e filtros salvos na pesquisa de clientes — 13/12/2026

Administrador e Supervisor podem selecionar clientes na pesquisa e aplicar, de uma vez, estágio, qualificação, inclusão ou remoção de marcador e transferência de operador. A rota `POST /api/v1/customers/batch` aceita até 200 clientes, recusa IDs repetidos e é tudo ou nada: se um cliente falhar (fora do tenant, operador fora da equipe da carteira, valor inválido), nenhum é alterado. Cada cliente alterado gera auditoria `batch_<ação>`. A transferência individual e a em lote usam a mesma validação. Os filtros da pesquisa podem ser salvos com nome, reaplicados e excluídos; ficam no navegador (`localStorage`), por usuário, e não são compartilhados entre máquinas.

Verificação: `npm run build` em `frontend/` passou. Pela API, o lote alterou estágio, incluiu e removeu marcador sem duplicar, recusou qualificação inválida, IDs repetidos e lista vazia com 422, recusou o Operador com 403 e, com operador inválido, cancelou o lote inteiro com 422; a transferência individual continuou funcionando. No navegador, como Supervisor, a barra de lote aplicou um marcador a dois clientes e o filtro salvo foi reaplicado depois de limpar a pesquisa; como Operador, a barra de lote não aparece. Os dados de teste foram restaurados.

## Encargos, periodicidade e quebra de acordo — 13/12/2026

A simulação de negociação calcula encargos sobre títulos vencidos: multa de 2%, juros de mora de 1% ao mês pro rata dia e honorários de 10% sobre saldo, multa e juros. O desconto incide sobre o valor atualizado. As parcelas podem ser mensais, quinzenais ou semanais, e a negociação guarda o motivo da inadimplência (opcional). No aceite, a diferença entre o valor acordado e o saldo do título vai para `charges` quando há encargos ou para `discount` quando há desconto. A rota `POST /api/v1/agreements/{id}/break` quebra um acordo ativo com motivo (atraso de parcela, desistência, renegociação ou outro) e observação: cada título volta ao saldo original menos o que já foi pago nele, o ajuste do aceite é desfeito, a negociação fica como quebrada e os títulos ficam livres para nova proposta. A quebra é recusada se houver pagamento pendente. Os percentuais são fixos em `backend/app/domain/financial.py`; não há quebra automática por atraso.

Verificação: `python -m unittest tests.test_encargos_quebra` em `backend/` passou (encargos, desconto sobre valor atualizado, periodicidade, validações e restauração dos títulos na quebra). `npm run build` em `frontend/` passou. Pela API, um título de R$ 3.536,00 vencido há 154 dias foi atualizado para R$ 4.167,05; com 10% de desconto, o acordo quinzenal de R$ 3.750,34 recebeu R$ 100,00, a quebra foi recusada com pagamento pendente e, depois da confirmação, aceita: o título voltou a R$ 3.436,00 em aberto e aceitou nova negociação. No navegador, o acordo quebrado mostrou o motivo e ocultou o registro de pagamento. Os dados de teste foram restaurados.

## Estágio, qualificação e marcadores do cliente — 13/12/2026

O cliente ganhou `stage` (novo, andamento, suspenso, finalizado), `qualification` (bom pagador, negociador, sem capacidade, contestador, não localizado) e `tags` (até 10 marcadores de até 30 caracteres, normalizados em minúsculas e sem repetição). Sem estágio gravado, o estágio exibido é automático: novo até o primeiro acionamento e em andamento depois. A ficha tem o painel "Classificação" para editar os três campos; o Operador pode alterá-los nos clientes da equipe, além de telefone e e-mail. A pesquisa filtra por estágio, qualificação e marcador e mostra estágio e marcadores na linha do cliente. A fila deixa de oferecer clientes suspensos, finalizados ou marcados como "não ligar" e mostra qualificação e marcadores no atendimento atual.

Verificação: validação testada com valores válidos e inválidos; `npm run build` em `frontend/` passou. Com a sessão do Operador, a API aceitou a classificação, recusou alterar o nome com 403 e a pesquisa encontrou o cliente pelos três filtros. No navegador, a ficha editou a classificação (remoção de marcador, estágio automático e marcador normalizado) e a fila caiu de 15 para 13 clientes ao marcar um "não ligar" e outro "finalizado". As classificações de teste foram desfeitas.

## Painel do operador — 13/12/2026

A rota `/app/meu-desempenho` mostra a produtividade do usuário da sessão e passou a ser a página inicial do Operador; Administrador e Supervisor também a acessam pelo menu. A API `/api/v1/dashboard/operator` calcula, no horário de Brasília, acionamentos do dia, taxa de contato, tempo médio, média diária dos últimos 7 dias, valor prometido no dia, acordos do dia originados de negociações do usuário e os últimos 10 acionamentos. Promessas dos últimos 30 dias são classificadas como cumpridas (pagamento confirmado do cliente entre a promessa e a data prometida), quebradas (data vencida sem esse pagamento) ou pendentes.

Verificação: `python -m unittest tests.test_painel_operador` em `backend/` passou, cobrindo a virada de dia em Brasília, o filtro por operador e a classificação das promessas. `npm run build` em `frontend/` passou. No navegador, o login do Operador abriu o painel com os acionamentos registrados nos testes anteriores.

## Promessa de pagamento e retorno agendado — 13/12/2026

No acionamento, o resultado "Promessa de pagamento" exige data e valor, e "Pediu retorno" exige data e hora. A ocorrência guarda `promise_date`, `promise_amount` (decimal com duas casas) e `callback_at`; a API recusa com 422 promessa sem data ou valor, valor não positivo, datas inválidas e retorno sem horário. O cadastro genérico de ocorrências ganhou os mesmos campos. A fila mostra "Meus agendamentos" com as promessas e retornos do operador cujo cliente não teve contato posterior, ordenados por data e marcados como atrasado, hoje ou com a data futura. A agenda é calculada a partir das 100 ocorrências mais recentes carregadas pela fila.

Verificação: `npm run build` em `frontend/` passou, e a validação foi testada com casos válidos e inválidos. No navegador, com a sessão do Operador, a tela barrou a promessa sem data e valor, gravou uma promessa de R$ 350,00 para hoje e a listou como "Hoje"; um retorno vencido criado pela API apareceu como "Atrasado".

## Acionamento na fila de cobrança — 13/12/2026

A fila de cobrança passou a seguir o fluxo de acionamento: o operador inicia o atendimento, escolhe um resultado padronizado agrupado em com contato e sem contato, e finaliza. A ocorrência é gravada com `result` (`com_contato` ou `sem_contato`) e `duration_seconds`, e a fila avança para o próximo cliente. Sem descrição, o nome do resultado é usado. A API aceita `duration_seconds` em ocorrências apenas como inteiro entre 0 e 4 horas.

Verificação: `npm run build` em `frontend/` passou. A API recusou durações `"abc"`, `-1` e `999999` com 422 e gravou 75 segundos. No navegador, com a sessão do Operador, um acionamento "Caixa postal" foi registrado com o tempo, apareceu no histórico e a fila passou ao cliente seguinte.

## Ficha de atendimento — 18/11/2026

A rota `/app/clientes/:id` usa uma tela de ficha de atendimento inspirada no modelo enviado. A API `/api/v1/customers/:id/record` reúne dados do cliente, contratos, títulos, acordos, pagamentos e ocorrências da empresa da sessão. A leitura é permitida aos três perfis; o retorno informa separadamente se o usuário pode alterar a ficha. O resumo financeiro usa valores decimais dos títulos em aberto e dos pagamentos confirmados. A interface oferece abas, contato, transferência, histórico exportável e atalhos aos agentes demonstrativos existentes. Não exibe dados cadastrais inexistentes nem simula um chat generativo.

Verificação: `npm run build` em `frontend/`, compilação Python e `git diff --check` passaram. Com a sessão do Operador, a API retornou ficha completa para um cliente da equipe e para outro fora dela, informando `can_manage=true` e `false` respectivamente. Uma ficha de outra empresa respondeu 404. A versão publicada foi aberta no Chrome e a ficha do cliente demonstrativo exibiu cabeçalho, abas, cadastro, contratos, valores, agente demonstrativo e ocorrências em uma janela compacta.

## Pesquisa de clientes — 18/11/2026

A rota `/app/clientes` abre o painel de pesquisa inspirado no modelo enviado. A API `/api/v1/customers/search` calcula valor em aberto, vencimento, atraso e situação do acordo a partir dos registros do tenant, com filtros e paginação no servidor. Administrador, Supervisor e Operador podem consultar todos os clientes do próprio tenant, inclusive quitados, suspensos e inativos. O Operador continua limitado às carteiras da equipe para registrar ocorrências e alterar fichas.

Na abertura da página, a tabela de clientes não aparece. É preciso preencher ao menos um filtro para habilitar o botão de pesquisa. Alterar ou limpar os filtros oculta os resultados anteriores. Uma busca iniciada pelo campo global da barra superior continua abrindo a página com o resultado correspondente.

Verificação local: `npm run build` em `frontend/`, compilação Python, preparação do pacote Cloudflare e `git diff --check` passaram. A API retornou os mesmos 30 clientes para os três perfis. O Operador abriu a ficha de um cliente fora de sua equipe; a alteração dessa ficha foi recusada com 404. Filtros por documento, contrato, credor, carteira, acordo, valor e atraso, além de ordenação, paginação e busca sem resultados, responderam corretamente. A conferência visual automática não foi possível nesta sessão porque o acesso ao navegador estava indisponível.

## Nomes e localização do código — 18/11/2026

As telas em `frontend/src/features/` foram agrupadas em pastas de domínio com nomes em português. Arquivos de entrada, sessão, navegação, componentes, estilos e serviços receberam nomes mais claros. As rotas da API agora estão em módulos chamados `autenticacao.py`, `administracao.py`, `cadastros.py`, `financeiro.py` e `indicadores_ia.py`. Os guias ficam em `docs/arquitetura/`, `docs/publicacao/` e `docs/planejamento/`. O [mapa de arquivos](arquitetura/mapa-de-arquivos.md) aponta para cada área.

Os caminhos exigidos pelas ferramentas e pelas regras do projeto, como `backend/app/core/storage.py`, `backend/app/domain/financial.py`, `scripts/seed_demo.py` e `frontend/src/components/shared/`, foram mantidos. As URLs da aplicação e da API não foram alteradas. O build do frontend, a compilação Python, o início da API, as rotas principais e a preparação do pacote Cloudflare passaram após a reorganização.

## Acessos demonstrativos — 17/11/2026

Os acessos de Administrador, Supervisor e Operador da empresa Aurora foram alterados para as três credenciais de teste fornecidas pelo proprietário. O seed novo e o armazenamento local usam os novos dados. Uma migração única no adapter de armazenamento atualiza as contas já persistidas na Cloudflare sem apagar os dados fictícios; sessões anteriores dessas contas são encerradas. A empresa Horizonte mantém os acessos demonstrativos anteriores.

Verificação local: os três logins novos responderam `200`, enquanto o e-mail antigo do Administrador respondeu `401`. O seed local, o pacote da Cloudflare e a migração idempotente foram conferidos. `npm run build` em `frontend/` e a compilação Python passaram.

## Login compacto — 17/11/2026

O cartão foi reduzido novamente em largura, tipografia e espaçamento. O botão da Microsoft, o separador e a nota de integração foram removidos. Em telas de até 400 px, o bloco de benefícios é ocultado para priorizar o formulário. O layout continua centralizado e mantém os campos acessíveis em telas pequenas.

`npm run build` em `frontend/` passou; a busca no código confirmou que não restam componentes ou estilos da entrada Microsoft. A conferência visual automatizada nesta revisão foi interrompida porque a ferramenta não conseguiu confirmar a URL da aba do navegador.

## Login sem credenciais iniciais — 17/11/2026

O formulário de login deixou de preencher automaticamente a conta demonstrativa. E-mail e senha começam vazios; os campos têm nomes estáveis e `autocomplete` apropriado para permitir o gerenciador de senhas do navegador. A forma e o momento da sugestão de credenciais dependem do navegador e das preferências do usuário.

`npm run build` em `frontend/` passou após a alteração. A inspeção do formulário confirma que não há valores iniciais no código; o Chrome headless local não retornou o DOM para uma conferência visual nesta sessão.

## Perfis e acesso — 17/11/2026

A matriz inicial tem Administrador, Supervisor e Operador. O perfil legado Superadministrador foi desativado no login, nas sessões, no cadastro e na demonstração gerada, sem apagar a implementação antiga. As páginas e a API aplicam as mesmas restrições de acesso. Operadores consultam clientes das carteiras da equipe, registram ocorrências, atualizam telefone/e-mail e atribuem fichas a outro operador autorizado da equipe. A fila de cobrança considera a atribuição. O dashboard gerencial e os relatórios são exclusivos de Administrador e Supervisor; usuários e configurações são exclusivos do Administrador. Os agentes de IA para Operador ficam limitados aos clientes autorizados, sem consulta gerencial.

A política atual é fixa. Permissões adicionais configuráveis pelo Administrador ainda não foram implementadas.

Verificação: `npm run build` em `frontend/`, compilação Python e checagem de whitespace passaram. Em uma base fictícia isolada, foram conferidos login dos três perfis, bloqueio de login e sessão do Superadministrador legado, acesso ao dashboard, usuários, configurações e agente gerencial, consulta limitada a 15 de 30 clientes, atualização de contato, registro de ocorrência e transferência aceita ou recusada conforme equipe e carteira.

## Atualização de 17/11/2026

A tela de login recebeu um novo layout centralizado, fundo roxo, painel translúcido e adaptação para celular conforme o modelo enviado pelo proprietário. O formulário existente, a opção de manter sessão, a visualização da senha e a recuperação de senha continuam disponíveis. A entrada com Microsoft foi removida na revisão mais recente porque a integração não existe.

`npm run build` em `frontend/` passou. A conferência visual local em desktop e celular foi concluída na revisão responsiva registrada abaixo.

## Alteração mais recente

As pastas de testes da API e da interface foram retiradas do repositório, junto com os comandos, configurações e dependências usados apenas por elas. Os arquivos de produção Python e TypeScript foram formatados para leitura, sem mudança intencional de comportamento. A aplicação e os comandos de publicação permanecem nos mesmos caminhos.

## Verificação atual

- `npm ci` e `npm run build` em `frontend/`: passaram após a limpeza e a formatação.
- `python -m compileall -q backend/app scripts cloudflare/worker.py`: passou após a formatação Python.
- API local: iniciou normalmente; `/api/v1/health`, login e dashboard responderam `200 OK`.
- Após o envio ao GitHub, conferir o build automático no painel da Cloudflare e a resposta de `/api/v1/health`.

## Revisão responsiva de 17/11/2026

O login foi compactado para janelas de desktop com pouca altura. Os layouts compartilhados foram ajustados para celular e tablet: navegação, filtros, cartões, formulários, gráficos, tabelas e painéis de configurações. As tabelas largas mantêm rolagem horizontal dentro do painel.

`npm run build` em `frontend/` passou. A conferência local com dados fictícios percorreu login e páginas internas em larguras de 320, 390, 768, 1024 e 1280 px. As capturas do login e de páginas representativas foram inspecionadas em 390 px; em 1280×720 o login cabe integralmente na janela. Em telas baixas de celular, a página rola verticalmente para manter os controles acessíveis.

### Correção da rolagem do login

O contêiner do login usava `overflow-x: hidden`, que criava uma área de rolagem vertical interna. A decoração circular fora da tela aumentava essa área e deixava um grande espaço vazio. O contêiner agora usa `overflow: clip`, sem barra interna; a página só rola quando o conteúdo ultrapassa a altura disponível. A medição no navegador confirmou altura do documento igual à janela em 1280×720 e 1267×630, sem largura excedente. Em 390×844 e 320×568, o conteúdo permanece acessível pela rolagem normal da página.

### Ajuste das proporções do login

O cartão, o logotipo, os textos, os campos e os botões foram reduzidos em conjunto para manter o formulário centralizado sem ocupar quase toda a tela. A versão compacta também atende janelas intermediárias com pouca altura. A conferência visual local foi feita em 1280×720, 700×630 e 390×844; nessas medidas, todo o login e o rodapé cabem na janela sem rolagem. Em 320×568, a página rola verticalmente para manter todos os controles acessíveis.

## Estado do produto

A demonstração usa dados fictícios, FastAPI, React e um Durable Object no Cloudflare. Os quatro agentes de IA ainda funcionam com regras determinísticas. PostgreSQL, provedor LLM real, integração bancária, envio de mensagens e recuperação de senha por e-mail não foram implementados.

As verificações automatizadas anteriores constam no histórico do Git, mas seus arquivos foram removidos por decisão do proprietário. Para mudanças futuras, conferir o build e os fluxos afetados antes de publicar.
