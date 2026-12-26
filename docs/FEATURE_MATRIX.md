# Matriz de funcionalidades — 01/11/2026

## Negociação por cliente e apuração de promessas — 17/12/2026

- **Nova negociação.** A ficha resolve o cliente pelo identificador. No menu Negociações, a busca por nome ou documento é paginada. A seleção carrega os títulos daquele cliente, com contrato, credor, vencimento, saldo e motivo de indisponibilidade. Simular e salvar verificam a carteira autorizada e a disponibilidade. Se outra proposta reservar um título, a tela atualiza a lista e mantém as demais escolhas válidas.
- **Promessa por valor.** Ficha, agenda, fila, busca e painel usam a mesma apuração em centavos. Contam pagamentos confirmados desde a criação da promessa, respeitando os títulos vinculados. A apuração exclui lançamentos pendentes e estornados. Uma promessa parcial exibe valor atribuído, saldo e atraso. Uma quitação após a data-limite em Brasília aparece como regularizada após o prazo.
- **Atribuição e revisão.** Uma promessa geral pode receber um pagamento sem título identificado quando o vínculo com ela for inequívoco. Sobreposições entre promessas do mesmo cliente, pagamentos sem identificação para uma promessa vinculada a títulos e promessas históricas sem valor exigem revisão. Uma parcela de pagamento ambígua fica sem atribuição automática. A sinalização é consultiva.
- **Indicadores.** O painel lista as promessas dos últimos 30 dias do operador. A taxa de cumprimento no prazo divide as cumpridas no prazo pelas promessas dessa janela com prazo encerrado, excluindo as que requerem revisão dos dois grupos. A busca por situação encontra clientes com pelo menos uma promessa correspondente. A fila considera o saldo das promessas vencidas mesmo após um novo contato.

## Pesquisa de clientes — 18/11/2026

A tela `/app/clientes` permite pesquisar por nome, CPF/CNPJ, contrato, telefone, credor, produto (carteira), status da cobrança, situação do acordo, vencimento, valor em aberto e dias de atraso. A lista de resultados fica oculta até o usuário preencher ao menos um filtro e pesquisar; ao alterar ou limpar filtros, ela volta a ficar oculta. Os resultados têm ordenação, paginação e acesso à ficha e ligação. Todos os três perfis consultam todos os clientes cadastrados da própria empresa, inclusive quitados e inativos. Ações como registrar ocorrência e alterar ficha continuam limitadas às carteiras autorizadas para o Operador. Produto corresponde à carteira nesta demonstração, pois não existe um cadastro separado de produtos.

## Ficha de atendimento — 18/11/2026

Ao abrir um cliente pesquisado, a ficha mostra identificação, situação de cobrança, cadastro, contatos, endereço, contratos e títulos, resumo financeiro, pagamentos, acordos e ocorrências. As abas organizam as seções. E-mail, WhatsApp, transferência, atualização de contato, nova ocorrência e acesso aos agentes demonstrativos aparecem conforme os dados e a permissão para atuar na carteira. Todos os perfis podem ler a ficha de qualquer cliente da própria empresa; ações sobre clientes fora da equipe continuam bloqueadas para o Operador. A aba Documentos mostra o estado vazio, pois ainda não há armazenamento de documentos. Dados como profissão, renda e estado civil não são exibidos porque não existem no cadastro atual.

## Login — 17/11/2026

O login abre com e-mail e senha vazios. Os campos mantêm os identificadores padrão de preenchimento do navegador, para que o usuário possa selecionar credenciais salvas quando o navegador oferecer essa opção.

As três contas demonstrativas da empresa Aurora usam os e-mails `adminteste@collectai.local`, `supteste@collectai.local` e `opteste@collectai.local`; as senhas correspondentes estão registradas no guia de publicação.

O cartão do login foi reduzido novamente para desktop e celular. A opção de entrada com Microsoft e o separador foram removidos da interface.

## Perfis ativos — 17/11/2026

| Funcionalidade | Administrador | Supervisor | Operador |
| --- | --- | --- | --- |
| Dashboard gerencial | Sim | Sim | Não |
| Meu desempenho (painel individual) | Sim | Sim | Sim |
| Consultar todos os clientes da empresa | Sim | Sim | Sim |
| Consultar carteiras operacionais | Sim | Sim | Apenas carteiras da equipe |
| Registrar ocorrências | Sim | Sim | Apenas clientes da equipe |
| Atualizar telefone e e-mail | Sim | Sim | Apenas clientes da equipe |
| Classificar cliente (estágio, qualificação, marcadores) | Sim | Sim | Apenas clientes da equipe |
| Transferir ficha para outro operador | Sim | Sim | Apenas na equipe da carteira |
| Quebrar acordo com motivo | Sim | Sim | Apenas clientes da equipe |
| Ações em lote na pesquisa de clientes (estágio, qualificação, marcador, transferência) | Sim | Sim | Não |
| Salvar filtros da pesquisa de clientes | Sim | Sim | Sim |
| Consultar agentes de IA demonstrativos | Sim | Sim | Apenas clientes da equipe; sem agente gerencial |
| Gerenciar usuários | Sim | Não | Não |
| Relatórios financeiros e analytics | Sim | Sim | Não |
| Configurar sistema | Sim | Não | Não |

O perfil `superadmin` permanece no código legado, mas não pode iniciar sessão, ser criado nem ser atribuído. A demonstração nova cria somente os três perfis ativos por empresa. Contas legadas desse perfil continuam armazenadas, porém sem acesso. O Operador acessa as carteiras ligadas à sua equipe; a transferência altera o operador responsável pela ficha e sua fila de cobrança. A matriz é inicial e fixa: a configuração de permissões adicionais pelo Administrador fica para uma etapa futura.

| Funcionalidade | Estado | Onde conferir |
| --- | --- | --- |
| Layout responsivo do login e das páginas internas | Ajustado para celular, tablet e desktop; login sem rolagem dupla e tabelas com rolagem no próprio painel | `frontend/src/estilos/login.css` e `frontend/src/estilos/responsividade.css` |
| Login, logout e sessão | Implementado para demo | `backend/app/modules/autenticacao.py` e `backend/app/core/seguranca.py` |
| Visual do login inspirado no modelo roxo com efeito de vidro | Implementado com cartão compacto e centralizado; conferido localmente em desktop e celular | `frontend/src/features/autenticacao/TelaLogin.tsx` e `frontend/src/estilos/login.css` |
| Entrada com Microsoft | Removida da interface; integração não implementada | `frontend/src/features/autenticacao/TelaLogin.tsx` |
| Isolamento por tenant e autorização por perfil | Implementado no servidor | `backend/app/domain/comum.py` e dependências de autenticação |
| Tema escuro/claro, sidebar e navegação | Implementado | `frontend/src/estrutura/` e `frontend/src/estilos/` |
| Credores, carteiras, clientes, contratos, títulos, ocorrências e equipes | CRUD básico | `backend/app/modules/cadastros.py` e `frontend/src/features/cadastros/` |
| Fila de cobrança e atendimento | Fila montada pela API (retornos, promessas quebradas, prioridade, maior atraso); atendimento na própria ficha com cronômetro, resultado, ligação ativa/receptiva, promessa, retorno e avanço para o próximo cliente | `backend/app/modules/pesquisa_clientes.py`, `frontend/src/features/cobrancas/` |
| Simulação, desconto, aprovação, aceite e acordo | Implementado | `backend/app/domain/financial.py` e `backend/app/modules/financeiro.py` |
| Pagamento demonstrativo, confirmação, estorno e saldo dos títulos | Implementado | `backend/app/modules/financeiro.py` |
| Dashboard e analytics | Métricas principais e filtros do dashboard implementados | `backend/app/modules/indicadores_ia.py` |
| Pesquisa de clientes: ações em lote e filtros salvos | Até 200 clientes por ação, tudo ou nada, com auditoria por cliente; filtros salvos no navegador, por usuário | `backend/app/modules/cadastros.py` e `frontend/src/features/cadastros/TelaPesquisaClientes.tsx` |
| Painel do operador | Acionamentos, contatos, tempo médio, acordos e valor prometido por período. Situação, saldo e cumprimento no prazo das promessas dos últimos 30 dias | `frontend/src/features/painel/TelaPainelOperador.tsx` |
| Quatro agentes determinísticos | Implementados em modo demo | `backend/app/modules/indicadores_ia.py` e `frontend/src/features/agentes_ia/` |
| Relatórios CSV e impressão/PDF do navegador | Parcial | `frontend/src/features/relatorios/` |
| Usuários, perfil, configurações e notificações | Parcial | `backend/app/modules/administracao.py` e respectivas telas |
| Auditoria | Implementação básica | `backend/app/domain/comum.py` |
| Regras de negociação por credor e cálculo por título | Implementado | `backend/app/domain/financial.py` e cadastro de credores |
| Simulação a partir da ficha, limites antecipados e comparação de duas condições | Implementado | `frontend/src/features/financeiro` e `GET /customers/{id}/negotiation-limits` |
| Prévia de regra de fila sobre a pesquisa (sem execução) | Implementado | `backend/app/modules/regua.py` e `frontend/src/features/cadastros/PreviaRegua.tsx` |
| Regras de fila salvas: versão, janela, responsável, execução manual reavaliada, histórico e pausa (sem agendador) | Implementado | `backend/app/modules/regua.py` e `frontend/src/features/cadastros/RegrasFila.tsx` |
| Pix simulado vinculado à parcela do acordo: gerar, cancelar, expirar e consultar por cliente, contrato ou situação (sem liquidação) | Implementado | `backend/app/modules/instrumentos.py` e `frontend/src/features/financeiro/InstrumentosPix.tsx` |
| Pix simulado: retorno do provedor, liquidação validada que altera o saldo uma vez, divergência em revisão, evento repetido e estorno | Implementado | `backend/app/modules/instrumentos.py`, `backend/app/modules/financeiro.py` e `frontend/src/features/financeiro/InstrumentosPix.tsx` |
| Mensagens por e-mail com estados verificáveis e provedor simulado (rascunho, tentativa, aceita, entregue, falha, resposta) | Implementado | `backend/app/modules/comunicacao.py` e `frontend/src/features/cadastros/PainelMensagens.tsx` |
| Campanhas versionadas por credor, atraso e vigência, com precedência, comparação de políticas e versão gravada na proposta | Implementado | `backend/app/domain/campanhas.py`, `backend/app/modules/campanhas.py` e `frontend/src/features/financeiro/TelaCampanhas.tsx` |
| Composição por título no aceite, centavos, calendário por credor e validade da proposta | Implementado | `backend/app/domain/financial.py` e `backend/app/modules/financeiro.py` |
| Agentes demonstrativos com títulos, condições comparadas e rascunhos por finalidade | Implementado | `backend/app/modules/assistente.py` e `frontend/src/features/agentes_ia` |
| Promessas, alegação de pagamento e linha do tempo na ficha | Implementado | `frontend/src/features/cadastros/LinhaDoTempo.tsx` |
| Vários contatos e referências por cliente, com bloqueio e telefone usado na ligação | Implementado | `backend/app/domain/contacts.py` e `frontend/src/features/cadastros/PainelContatos.tsx` |
| Contraproposta, histórico, impressão da proposta, vencimento e pagamento por parcela | Implementado | `backend/app/modules/financeiro.py` e `frontend/src/features/financeiro/PropostaAcordo.tsx` |
| Painel do operador por período, acordos e agendamentos; busca e categorias nas notificações | Implementado | `frontend/src/features/painel/TelaPainelOperador.tsx` |
| Comissão do operador | Pendente, falta a regra de cálculo | — |
| Filtros avançados e salvos no servidor, suspensão com prazo e distribuição de carteira | Implementado | `frontend/src/features/cadastros/Distribuicao.tsx` e `backend/app/modules/cadastros.py` |
| Recuperação de senha por e-mail | Indisponível, sinalizado na interface | — |
| Provedor LLM real, bots e integrações externas | Pendente | — |
| PostgreSQL e migrações | Pendente | — |
| Demonstração Cloudflare (FastAPI, React e Durable Object) | Publicada | `cloudflare/` e [guia de publicação](publicacao/cloudflare-demo.md) |

As pastas de testes automatizados foram removidas em 01/11/2026 a pedido do proprietário. O estado funcional acima não mudou; cada fluxo alterado precisa de conferência manual antes de ser considerado pronto.
