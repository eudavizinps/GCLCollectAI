export type Field = {
  key: string
  label: string
  type?: 'text' | 'date' | 'datetime-local' | 'number' | 'email' | 'textarea' | 'select'
  required?: boolean
  resource?: string
  options?: { value: string; label: string }[]
}
export type ResourceConfig = {
  resource: string
  path: string
  title: string
  singular: string
  description: string
  columns: string[]
  fields: Field[]
  readOnly?: boolean
}

const status: Field = {
  key: 'status',
  label: 'Status',
  type: 'select',
  options: [
    { value: 'active', label: 'Ativo' },
    { value: 'inactive', label: 'Inativo' },
  ],
}

export const resources: Record<string, ResourceConfig> = {
  clientes: {
    resource: 'customers',
    path: '/app/clientes',
    title: 'Clientes',
    singular: 'cliente',
    description: 'Pessoas, contatos e histórico financeiro em um só lugar.',
    columns: ['name', 'document', 'email', 'phone', 'status'],
    fields: [
      {
        key: 'kind',
        label: 'Tipo',
        type: 'select',
        options: [
          { value: 'person', label: 'Pessoa física' },
          { value: 'company', label: 'Pessoa jurídica' },
        ],
      },
      { key: 'name', label: 'Nome / razão social', required: true },
      { key: 'document', label: 'CPF / CNPJ', required: true },
      { key: 'email', label: 'E-mail', type: 'email' },
      { key: 'phone', label: 'Telefone' },
      { key: 'portfolio_id', label: 'Carteira', type: 'select', resource: 'portfolios' },
      { key: 'address', label: 'Endereço' },
      { key: 'zip_code', label: 'CEP' },
      { key: 'city', label: 'Cidade' },
      { key: 'state', label: 'UF' },
      { key: 'notes', label: 'Observações', type: 'textarea' },
      status,
    ],
  },
  credores: {
    resource: 'creditors',
    path: '/app/credores',
    title: 'Credores',
    singular: 'credor',
    description: 'Organizações vinculadas às carteiras de cobrança.',
    columns: ['name', 'document', 'email', 'status'],
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'document', label: 'CNPJ' },
      { key: 'email', label: 'E-mail', type: 'email' },
      { key: 'phone', label: 'Telefone' },
      // regras de negociação: em branco vale o padrão do sistema
      { key: 'fine_pct', label: 'Multa % (padrão 2)', type: 'number' },
      { key: 'interest_pct', label: 'Juros % ao mês (padrão 1)', type: 'number' },
      { key: 'fees_pct', label: 'Honorários % (padrão 10)', type: 'number' },
      { key: 'max_discount_principal', label: 'Desconto máx. principal % (padrão 30)', type: 'number' },
      { key: 'max_discount_fine', label: 'Desconto máx. multa % (padrão 30)', type: 'number' },
      { key: 'max_discount_interest', label: 'Desconto máx. juros % (padrão 30)', type: 'number' },
      { key: 'max_discount_fees', label: 'Desconto máx. honorários % (padrão 30)', type: 'number' },
      { key: 'min_down_pct', label: 'Entrada mínima % (padrão 0)', type: 'number' },
      { key: 'max_installments', label: 'Máximo de parcelas (padrão 12)', type: 'number' },
      { key: 'min_installment', label: 'Parcela mínima R$ (padrão 50)', type: 'number' },
      { key: 'due_rule', label: 'Vencimento mensal (sem seleção: a cada 30 dias)', type: 'select',
        options: [{ value: 'mesmo_dia', label: 'Mesmo dia do mês' }] },
      { key: 'payment_instructions', label: 'Instruções de pagamento', type: 'textarea' },
      status,
    ],
  },
  carteiras: {
    resource: 'portfolios',
    path: '/app/carteiras',
    title: 'Carteiras',
    singular: 'carteira',
    description: 'Distribuição operacional por credor e equipe.',
    columns: ['name', 'code', 'creditor_id', 'responsible', 'status'],
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'code', label: 'Código' },
      {
        key: 'creditor_id',
        label: 'Credor',
        type: 'select',
        resource: 'creditors',
        required: true,
      },
      { key: 'description', label: 'Descrição', type: 'textarea' },
      { key: 'responsible', label: 'Responsável' },
      { key: 'team_id', label: 'Equipe', type: 'select', resource: 'teams' },
      status,
    ],
  },
  contratos: {
    resource: 'contracts',
    path: '/app/contratos',
    title: 'Contratos',
    singular: 'contrato',
    description: 'Relações contratuais e títulos vinculados.',
    columns: ['number', 'customer_id', 'amount', 'date', 'status'],
    fields: [
      { key: 'number', label: 'Número', required: true },
      {
        key: 'customer_id',
        label: 'Cliente',
        type: 'select',
        resource: 'customers',
        required: true,
      },
      { key: 'creditor_id', label: 'Credor', type: 'select', resource: 'creditors' },
      { key: 'portfolio_id', label: 'Carteira', type: 'select', resource: 'portfolios' },
      { key: 'amount', label: 'Valor', type: 'number', required: true },
      { key: 'date', label: 'Data', type: 'date' },
      { key: 'description', label: 'Descrição', type: 'textarea' },
      status,
    ],
  },
  titulos: {
    resource: 'receivables',
    path: '/app/titulos',
    title: 'Títulos',
    singular: 'título',
    description: 'Acompanhe vencimentos, encargos e saldos.',
    columns: ['number', 'customer_id', 'principal', 'balance', 'due_date', 'status'],
    fields: [
      { key: 'number', label: 'Número', required: true },
      {
        key: 'customer_id',
        label: 'Cliente',
        type: 'select',
        resource: 'customers',
        required: true,
      },
      { key: 'contract_id', label: 'Contrato', type: 'select', resource: 'contracts' },
      { key: 'portfolio_id', label: 'Carteira', type: 'select', resource: 'portfolios' },
      { key: 'principal', label: 'Principal', type: 'number', required: true },
      { key: 'interest', label: 'Juros', type: 'number' },
      { key: 'fee', label: 'Multa', type: 'number' },
      { key: 'discount', label: 'Desconto', type: 'number' },
      { key: 'due_date', label: 'Vencimento', type: 'date', required: true },
    ],
  },
  ocorrencias: {
    resource: 'occurrences',
    path: '/app/cobrancas/ocorrencias',
    title: 'Ocorrências',
    singular: 'ocorrência',
    description: 'Histórico de contatos e resultados da operação.',
    columns: ['customer_id', 'type', 'channel', 'result', 'at'],
    fields: [
      {
        key: 'customer_id',
        label: 'Cliente',
        type: 'select',
        resource: 'customers',
        required: true,
      },
      {
        key: 'type',
        label: 'Tipo',
        type: 'select',
        options: [
          { value: 'ligacao', label: 'Ligação' },
          { value: 'nao_atendeu', label: 'Não atendeu' },
          { value: 'telefone_incorreto', label: 'Telefone incorreto' },
          { value: 'retorno', label: 'Retorno solicitado' },
          { value: 'contestacao', label: 'Contestação' },
          { value: 'promessa', label: 'Promessa de pagamento' },
        ],
      },
      {
        key: 'channel',
        label: 'Canal',
        type: 'select',
        options: [
          { value: 'telefone', label: 'Telefone' },
          { value: 'email', label: 'E-mail' },
          { value: 'interno', label: 'Interno' },
        ],
      },
      { key: 'description', label: 'Descrição', type: 'textarea', required: true },
      { key: 'result', label: 'Resultado' },
      { key: 'next_action', label: 'Próxima ação' },
      { key: 'promise_date', label: 'Data da promessa', type: 'date' },
      { key: 'promise_amount', label: 'Valor da promessa', type: 'number' },
      { key: 'callback_at', label: 'Retorno agendado', type: 'datetime-local' },
    ],
  },
  equipes: {
    resource: 'teams',
    path: '/app/equipes',
    title: 'Equipes',
    singular: 'equipe',
    description: 'Grupos responsáveis pela operação.',
    columns: ['name', 'supervisor_id', 'status'],
    fields: [
      { key: 'name', label: 'Nome', required: true },
      { key: 'supervisor_id', label: 'Supervisor', type: 'select', resource: 'users' },
      status,
    ],
  },
  auditoria: {
    resource: 'audit',
    path: '/app/auditoria',
    title: 'Auditoria',
    singular: 'registro',
    description: 'Alterações administrativas, financeiras e execuções de IA.',
    columns: ['at', 'user_name', 'action', 'entity', 'details'],
    fields: [],
    readOnly: true,
  },
}

export const fieldLabel = (key: string) =>
  Object.values(resources)
    .flatMap((resource) => resource.fields)
    .find((field) => field.key === key)?.label ||
  (
    {
      balance: 'Saldo',
      at: 'Data',
      user_name: 'Usuário',
      action: 'Ação',
      entity: 'Entidade',
      details: 'Detalhes',
    } as Record<string, string>
  )[key] ||
  key
