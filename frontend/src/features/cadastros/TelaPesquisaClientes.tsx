import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ClipboardList,
  Eye, FileText, Filter, IdCard, Layers3, List, MoreVertical,
  Phone, Save, Search, SlidersHorizontal, Trash2, UserRound, UsersRound, X,
} from 'lucide-react'
import { get, post, type Paged, type User } from '../../servicos/api'
import { useAuth } from '../../app/ContextoAutenticacao'
import { qualificationLabels, stageLabels, tagSuggestions } from './classificacao'
import { Distribution } from './Distribuicao'
import { RulePreview } from './PreviaRegua'
import { SavedRules } from './RegrasFila'

type Filters = {
  q: string
  name: string; document: string; contract: string; phone: string
  creditor_id: string; portfolio_id: string; collection_status: string; agreement_status: string
  stage: string; qualification: string; tag: string
  due_from: string; due_to: string; amount_from: string; amount_to: string
  delay_from: string; delay_to: string
  operator_id: string; team_id: string; callback: string; promise: string
  idle_days: string; called_today: string
}
type SavedFilter = {
  id: string; name: string; filters: Partial<Filters>; public: boolean; can_delete: boolean
}

type CustomerResult = {
  id: string; name: string; customer_status: string; document: string; phone: string; contract: string
  creditor: string; portfolio: string; amount: string; due_date: string | null
  delay_days: number; status: string; agreement_status: string
  stage: string; qualification: string; tags: string[]
  can_manage: boolean
}
type Option = { id: string; name: string; team_id?: string }
type SearchResponse = Paged<CustomerResult> & { creditors: Option[]; portfolios: Option[]; tags: string[]
  teams: Option[]; operators: Option[]
}

const emptyFilters: Filters = {
  q: '',
  name: '', document: '', contract: '', phone: '', creditor_id: '', portfolio_id: '',
  collection_status: '', agreement_status: '', stage: '', qualification: '', tag: '',
  due_from: '', due_to: '',
  amount_from: '', amount_to: '', delay_from: '', delay_to: '',
  operator_id: '', team_id: '', callback: '', promise: '', idle_days: '', called_today: '',
}

const statuses: Record<string, string> = {
  overdue: 'Em atraso', due_today: 'Vence hoje', collection: 'Em cobrança',
  agreement: 'Acordo ativo', paid: 'Quitado',
}

const batchActions: Record<string, string> = {
  stage: 'Alterar estágio',
  qualification: 'Alterar qualificação',
  add_tag: 'Adicionar marcador',
  remove_tag: 'Remover marcador',
  transfer: 'Distribuir para operador',
}

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const hasCriteria = (filters: Filters) =>
  Object.entries(filters).some(([key, value]) => key !== 'q' && value.trim() !== '')

function formatDocument(value: string) {
  const digits = value.replace(/\D/g, '')
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  return value || '—'
}

function formatDate(value: string | null) {
  if (!value) return '—'
  const [year, month, day] = value.split('-')
  return `${day}/${month}/${year}`
}

function field(
  label: string, key: keyof Filters, filters: Filters,
  setFilters: (value: Filters) => void, placeholder: string,
  Icon: typeof Search, type = 'text',
) {
  return <label className="customer-filter" key={key}>
    <span>{label}</span>
    <span className="customer-input"><Icon size={17} aria-hidden="true" />
      <input type={type} value={filters[key]} placeholder={placeholder}
        onChange={(event) => setFilters({ ...filters, [key]: event.target.value })} />
    </span>
  </label>
}

function choice(
  label: string, key: keyof Filters, filters: Filters,
  setFilters: (value: Filters) => void, Icon: typeof Search,
  options: { value: string; label: string }[],
) {
  return <label className="customer-filter" key={key}>
    <span>{label}</span>
    <span className="customer-input"><Icon size={17} aria-hidden="true" />
      <select value={filters[key]} onChange={(event) => setFilters({ ...filters, [key]: event.target.value })}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </span>
  </label>
}

function range(
  label: string, from: keyof Filters, to: keyof Filters,
  filters: Filters, setFilters: (value: Filters) => void,
  Icon: typeof Search, type: string,
) {
  return <fieldset className="customer-filter customer-range" key={from}>
    <legend>{label}</legend>
    <div className="customer-range-inputs">
      <span className="customer-input"><Icon size={17} aria-hidden="true" />
        <input aria-label={`${label} de`} type={type} min={type === 'number' ? 0 : undefined}
          step={type === 'number' ? 'any' : undefined} placeholder="De" value={filters[from]}
          onChange={(event) => setFilters({ ...filters, [from]: event.target.value })} />
      </span>
      <span className="customer-input">
        <input aria-label={`${label} até`} type={type} min={type === 'number' ? 0 : undefined}
          step={type === 'number' ? 'any' : undefined} placeholder="Até" value={filters[to]}
          onChange={(event) => setFilters({ ...filters, [to]: event.target.value })} />
      </span>
    </div>
  </fieldset>
}

export function CustomerSearchPage() {
  const [params] = useSearchParams()
  const query = params.get('q') || ''
  const { user } = useAuth()
  const stateKey = `collectai-pesquisa-${user?.id}`
  // voltando da ficha, reabre a pesquisa onde estava; uma busca nova pelo topo vale mais
  const [kept] = useState(() => (query ? null : JSON.parse(sessionStorage.getItem(stateKey) || 'null')))
  const lastQuery = useRef(query)
  const [filters, setFilters] = useState<Filters>(kept?.applied ?? { ...emptyFilters, name: query, q: query })
  const [applied, setApplied] = useState<Filters>(kept?.applied ?? { ...emptyFilters, name: query, q: query })
  const [hasSearched, setHasSearched] = useState<boolean>(kept?.hasSearched ?? Boolean(query.trim()))
  const [advanced, setAdvanced] = useState(true)
  const [creditors, setCreditors] = useState<Option[]>([])
  const [portfolios, setPortfolios] = useState<Option[]>([])
  const [tagOptions, setTagOptions] = useState<string[]>([])
  const [rows, setRows] = useState<CustomerResult[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState<number>(kept?.page ?? 1)
  const [size, setSize] = useState<number>(kept?.size ?? 10)
  const [sort, setSort] = useState<string>(kept?.sort ?? 'due_asc')
  const [selected, setSelected] = useState<string[]>([])
  const [saved, setSaved] = useState<SavedFilter[]>([])
  const [savedId, setSavedId] = useState<string>(kept?.savedId ?? '')
  const [teams, setTeams] = useState<Option[]>([])
  const [allOperators, setAllOperators] = useState<Option[]>([])
  const [batchAction, setBatchAction] = useState('stage')
  const [batchValue, setBatchValue] = useState('')
  const [operators, setOperators] = useState<User[]>([])
  const [notice, setNotice] = useState('')
  const [batchBusy, setBatchBusy] = useState(false)
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const [loading, setLoading] = useState(Boolean(query.trim() || kept?.hasSearched))
  const [error, setError] = useState('')

  useEffect(() => {
    sessionStorage.setItem(stateKey, JSON.stringify({ applied, hasSearched, page, size, sort, savedId }))
  }, [applied, hasSearched, page, size, sort, savedId])

  useEffect(() => {
    if (lastQuery.current === query) return
    lastQuery.current = query
    const next = { ...emptyFilters, name: query, q: query }
    setFilters(next)
    setApplied(next)
    setHasSearched(Boolean(query.trim()))
    setLoading(Boolean(query.trim()))
    setRows([])
    setTotal(0)
    setPage(1)
  }, [query])

  useEffect(() => {
    get<SearchResponse>('/customers/search?size=1')
      .then((data) => {
        setCreditors(data.creditors)
        setPortfolios(data.portfolios)
        setTagOptions(data.tags)
        setTeams(data.teams)
        setAllOperators(data.operators)
      })
      .catch((reason) => setError((reason as Error).message))
  }, [])

  const loadSaved = () => get<SavedFilter[]>('/saved-filters').then(setSaved)

  useEffect(() => {
    if (!user?.id) return
    // filtros antigos ficavam no navegador: sobem para o servidor uma única vez
    const key = `collectai-filtros-${user.id}`
    const local: Record<string, Filters> = JSON.parse(localStorage.getItem(key) || '{}')
    Promise.all(
      Object.entries(local).map(([name, filters]) =>
        post('/saved-filters', {
          name,
          filters: Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
        }),
      ),
    )
      .then(() => localStorage.removeItem(key))
      .then(loadSaved)
      .catch((reason) => setError((reason as Error).message))
  }, [user?.id])

  useEffect(() => {
    if (!hasSearched || !hasCriteria(applied)) {
      setLoading(false)
      return
    }
    const controller = new AbortController()
    const searchParams = new URLSearchParams({ page: String(page), size: String(size), sort })
    Object.entries(applied).forEach(([key, value]) => {
      if (value && !(key === 'name' && applied.q === applied.name)) searchParams.set(key, value)
    })
    setLoading(true)
    setError('')
    get<SearchResponse>(`/customers/search?${searchParams}`)
      .then((data) => {
        if (controller.signal.aborted) return
        setRows(data.items)
        setTotal(data.total)
        setCreditors(data.creditors)
        setPortfolios(data.portfolios)
        setTagOptions(data.tags)
        setSelected([])
      })
      .catch((reason) => { if (!controller.signal.aborted) setError((reason as Error).message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [applied, hasSearched, page, size, sort])

  const updateFilters = (next: Filters) => {
    setFilters(next)
    setHasSearched(false)
    setRows([])
    setTotal(0)
    setSelected([])
    setError('')
  }
  const search = (event: FormEvent) => {
    event.preventDefault()
    if (!hasCriteria(filters)) return
    setPage(1)
    setApplied({ ...filters, q: filters.name === query ? query : '' })
    setHasSearched(true)
  }
  const clear = () => {
    setFilters({ ...emptyFilters })
    setApplied({ ...emptyFilters })
    setHasSearched(false)
    setRows([])
    setTotal(0)
    setSelected([])
    setError('')
    setPage(1)
  }
  const saveCurrent = async () => {
    const name = window.prompt('Nome do filtro')?.trim()
    if (!name || !hasCriteria(filters)) return
    const isPublic =
      user?.role !== 'operator' && window.confirm('Compartilhar com toda a empresa?')
    try {
      const created = await post<{ id: string }>('/saved-filters', {
        name,
        public: isPublic,
        filters: Object.fromEntries(
          Object.entries({ ...filters, q: '' }).filter(([, value]) => value),
        ),
      })
      await loadSaved()
      setSavedId(created.id)
    } catch (reason) {
      setError((reason as Error).message)
    }
  }
  const applySaved = (id: string) => {
    setSavedId(id)
    const found = saved.find((item) => item.id === id)
    if (!found) return
    const next = { ...emptyFilters, ...found.filters }
    setFilters(next)
    setApplied(next)
    setPage(1)
    setHasSearched(true)
  }
  const removeSaved = async () => {
    try {
      await post(`/saved-filters/${savedId}/delete`)
      setSavedId('')
      await loadSaved()
    } catch (reason) {
      setError((reason as Error).message)
    }
  }
  useEffect(() => {
    if (batchAction !== 'transfer' || !selected.length) return
    get<User[]>(`/operators?customer_id=${encodeURIComponent(selected[0])}`)
      .then(setOperators)
      .catch((reason) => setError((reason as Error).message))
  }, [batchAction, selected])
  const applyBatch = async () => {
    if (!window.confirm(`${batchActions[batchAction]} em ${selected.length} cliente(s)?`)) return
    setBatchBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await post<{ updated: number }>('/customers/batch', {
        customer_ids: selected,
        action: batchAction,
        value: batchValue,
      })
      setNotice(`${result.updated} cliente(s) atualizado(s).`)
      setBatchValue('')
      setApplied({ ...applied })
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBatchBusy(false)
    }
  }
  const toggleRow = (id: string) => setSelected((current) =>
    current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
  )
  const pages = Math.max(1, Math.ceil(total / size))
  const first = total ? (page - 1) * size + 1 : 0
  const last = Math.min(page * size, total)

  const ruleFilters = Object.fromEntries(
    Object.entries(applied).filter(([key, value]) => value && !(key === 'name' && applied.q === applied.name)))
  return <div className="customer-search-page">
    <div className="customer-page-heading">
      <span className="customer-heading-icon"><UsersRound size={28} /></span>
      <div><h1>Pesquisa de Clientes</h1><p>Encontre clientes cadastrados e filtre conforme a necessidade.</p></div>
    </div>

    <form className="customer-search-panel" onSubmit={search}>
      <div className="customer-panel-heading">
        <h2><Filter size={21} /> Filtros de Pesquisa</h2>
        <div className="customer-panel-actions">
          <select aria-label="Filtros salvos" className="customer-outline-button" value={savedId}
            onChange={(event) => applySaved(event.target.value)}>
            <option value="">Filtros salvos</option>
            {saved.map((item) => <option key={item.id} value={item.id}>{item.name}{item.public ? ' (empresa)' : ''}</option>)}
          </select>
          {saved.find((item) => item.id === savedId)?.can_delete && <button type="button" className="customer-outline-button"
            onClick={() => void removeSaved()} aria-label="Excluir filtro selecionado"><Trash2 size={16} /></button>}
          <button type="button" className="customer-outline-button" onClick={() => void saveCurrent()}
            disabled={!hasCriteria(filters)}><Save size={16} /> Salvar Filtro</button>
          <button type="button" className="customer-outline-button" onClick={clear}><X size={16} /> Limpar Filtros</button>
          <button type="button" className="customer-outline-button" aria-expanded={advanced}
            onClick={() => setAdvanced(!advanced)}><SlidersHorizontal size={17} /> Filtros Avançados <ChevronDown size={15} /></button>
        </div>
      </div>
      <div className="customer-filters-grid">
        {field('Nome do Cliente', 'name', filters, updateFilters, 'Digite o nome do cliente', UserRound)}
        {field('CPF / CNPJ', 'document', filters, updateFilters, '000.000.000-00', IdCard)}
        {field('Contrato', 'contract', filters, updateFilters, 'Digite o nº do contrato', FileText)}
        {field('Telefone', 'phone', filters, updateFilters, '(21) 90000-0000', Phone)}
        {advanced && <>
          {choice('Credor', 'creditor_id', filters, updateFilters, FileText, [
            { value: '', label: 'Selecione o credor' },
            ...creditors.map((item) => ({ value: item.id, label: String(item.name || '') })),
          ])}
          {choice('Produto', 'portfolio_id', filters, updateFilters, Layers3, [
            { value: '', label: 'Selecione o produto' },
            ...portfolios.map((item) => ({ value: item.id, label: String(item.name || '') })),
          ])}
          {choice('Status da Cobrança', 'collection_status', filters, updateFilters, List, [
            { value: '', label: 'Todos os status' },
            ...Object.entries(statuses).map(([value, label]) => ({ value, label })),
          ])}
          {choice('Situação do Acordo', 'agreement_status', filters, updateFilters, ClipboardList, [
            { value: '', label: 'Todos' }, { value: 'active', label: 'Acordo ativo' },
            { value: 'broken', label: 'Acordo quebrado' }, { value: 'paid', label: 'Acordo quitado' },
            { value: 'none', label: 'Sem acordo' },
          ])}
          {choice('Estágio', 'stage', filters, updateFilters, List, [
            { value: '', label: 'Todos os estágios' },
            ...Object.entries(stageLabels).map(([value, label]) => ({ value, label })),
          ])}
          {choice('Qualificação', 'qualification', filters, updateFilters, ClipboardList, [
            { value: '', label: 'Todas' },
            ...Object.entries(qualificationLabels).map(([value, label]) => ({ value, label })),
          ])}
          {choice('Marcador', 'tag', filters, updateFilters, List, [
            { value: '', label: 'Todos' },
            ...tagOptions.map((tag) => ({ value: tag, label: tag })),
          ])}
          {choice('Equipe', 'team_id', filters, updateFilters, UsersRound, [
            { value: '', label: 'Todas' },
            ...teams.map((item) => ({ value: item.id, label: item.name })),
          ])}
          {choice('Operador', 'operator_id', filters, updateFilters, UserRound, [
            { value: '', label: 'Todos' }, { value: 'none', label: 'Sem operador' },
            ...allOperators.map((item) => ({ value: item.id, label: item.name })),
          ])}
          {choice('Retorno agendado', 'callback', filters, updateFilters, CalendarDays, [
            { value: '', label: 'Todos' }, { value: 'sim', label: 'Com retorno' },
            { value: 'atrasado', label: 'Retorno atrasado' }, { value: 'nao', label: 'Sem retorno' },
          ])}
          {choice('Promessa', 'promise', filters, updateFilters, ClipboardList, [
            { value: '', label: 'Todas' }, { value: 'pending', label: 'Em aberto' },
            { value: 'kept', label: 'Cumprida no prazo' }, { value: 'partial', label: 'Parcial' },
            { value: 'late', label: 'Regularizada após o prazo' }, { value: 'broken', label: 'Vencida sem pagamento' },
            { value: 'overdue', label: 'Vencida com saldo' }, { value: 'review', label: 'Requer revisão' },
            { value: 'none', label: 'Sem promessa' },
          ])}
          {choice('Acionado hoje', 'called_today', filters, updateFilters, Phone, [
            { value: '', label: 'Todos' }, { value: 'sim', label: 'Sim' }, { value: 'nao', label: 'Não' },
          ])}
          {field('Dias sem acionamento (mín.)', 'idle_days', filters, updateFilters, 'Ex.: 7', CalendarDays, 'number')}
          {range('Vencimento', 'due_from', 'due_to', filters, updateFilters, CalendarDays, 'date')}
          {range('Valor da Dívida', 'amount_from', 'amount_to', filters, updateFilters, Search, 'number')}
          {range('Atraso (dias)', 'delay_from', 'delay_to', filters, updateFilters, CalendarDays, 'number')}
        </>}
        <button className="customer-search-button" type="submit" disabled={!hasCriteria(filters)}><Search size={20} /> Pesquisar Clientes</button>
      </div>
    </form>

    {user?.role !== 'operator' && <Distribution portfolios={portfolios} operators={allOperators}
      onApplied={() => setApplied({ ...applied })} />}
    {user?.role !== 'operator' && hasSearched && <RulePreview filters={ruleFilters} />}
    {user?.role !== 'operator' && <SavedRules filters={hasSearched ? ruleFilters : {}} />}

    {error && !hasSearched && <div className="error-banner" role="alert">{error}</div>}
    {hasSearched && <section className="customer-results-panel" aria-label="Resultado da pesquisa">
      <div className="customer-results-heading">
        <div className="customer-results-title"><span className="customer-list-icon"><List size={20} /></span>
          <h2>Resultado da Pesquisa</h2><span className="customer-count">{total} clientes encontrados</span>
        </div>
        <div className="customer-results-controls">
          <label>Ordenar por: <select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1) }}>
            <option value="due_asc">Vencimento (mais próximo)</option>
            <option value="due_desc">Vencimento (mais distante)</option>
            <option value="name">Nome (A–Z)</option>
            <option value="amount_desc">Maior dívida</option>
            <option value="delay_desc">Maior atraso</option>
          </select></label>
          <label>Exibir: <select value={size} onChange={(event) => { setSize(Number(event.target.value)); setPage(1) }}>
            <option value={5}>5 por página</option><option value={10}>10 por página</option>
            <option value={20}>20 por página</option><option value={50}>50 por página</option>
          </select></label>
        </div>
      </div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      {notice && <div className="success-banner" role="status">{notice}</div>}
      {selected.length > 0 && user?.role !== 'operator' && <div className="customer-filters-grid" aria-label="Ações em lote">
        <label className="customer-filter"><span>Ação em lote ({selected.length} selecionado(s))</span>
          <span className="customer-input"><select value={batchAction}
            onChange={(event) => { setBatchAction(event.target.value); setBatchValue('') }}>
            {Object.entries(batchActions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></span>
        </label>
        <label className="customer-filter"><span>Valor</span>
          <span className="customer-input">
            {batchAction === 'stage' && <select value={batchValue} onChange={(event) => setBatchValue(event.target.value)}>
              <option value="">Automático</option>
              {Object.entries(stageLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>}
            {batchAction === 'qualification' && <select value={batchValue} onChange={(event) => setBatchValue(event.target.value)}>
              <option value="">Sem qualificação</option>
              {Object.entries(qualificationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>}
            {(batchAction === 'add_tag' || batchAction === 'remove_tag') && <>
              <input value={batchValue} list="batch-tag-suggestions" placeholder="Marcador"
                onChange={(event) => setBatchValue(event.target.value)} />
              <datalist id="batch-tag-suggestions">
                {[...new Set([...tagSuggestions, ...tagOptions])].map((tag) => <option key={tag} value={tag} />)}
              </datalist>
            </>}
            {batchAction === 'transfer' && <select value={batchValue} onChange={(event) => setBatchValue(event.target.value)}>
              <option value="">Selecione o operador</option>
              {operators.map((operator) => <option key={operator.id} value={operator.id}>{operator.name}</option>)}
            </select>}
          </span>
        </label>
        <button type="button" className="customer-search-button" onClick={() => void applyBatch()}
          disabled={batchBusy || (['add_tag', 'remove_tag', 'transfer'].includes(batchAction) && !batchValue.trim())}>
          Aplicar aos selecionados
        </button>
      </div>}
      <div className="customer-table-scroll">
        <table className="customer-results-table">
          <thead><tr>
            <th><input type="checkbox" aria-label="Selecionar clientes da página" checked={rows.length > 0 && selected.length === rows.length}
              onChange={(event) => setSelected(event.target.checked ? rows.map((row) => row.id) : [])} /></th>
            <th>Cliente</th><th>CPF / CNPJ</th><th>Contrato</th><th>Credor</th>
            <th>Valor (R$)</th><th>Vencimento</th><th>Atraso</th><th>Status</th><th>Ações</th>
          </tr></thead>
          <tbody>
            {rows.map((row) => <tr key={row.id}>
              <td><input type="checkbox" aria-label={`Selecionar ${row.name}`} checked={selected.includes(row.id)} onChange={() => toggleRow(row.id)} /></td>
              <td className="customer-name"><Link to={`/app/clientes/${row.id}`}>{row.name}</Link>
                {row.customer_status !== 'active' && <span className="customer-inactive">{row.customer_status === 'suspended' ? 'Suspenso' : 'Inativo'}</span>}
                <small>{row.portfolio} · {stageLabels[row.stage] || row.stage}{row.tags.length ? ` · ${row.tags.join(', ')}` : ''}</small></td>
              <td>{formatDocument(row.document)}</td><td>{row.contract || '—'}</td><td>{row.creditor || '—'}</td>
              <td>{money.format(Number(row.amount))}</td><td>{formatDate(row.due_date)}</td>
              <td>{row.delay_days ? <span className="customer-delay">{row.delay_days} dias</span> : '—'}</td>
              <td><span className={`customer-status ${row.status}`}>{statuses[row.status] || row.status}</span></td>
              <td><div className="customer-row-actions">
                <Link to={`/app/clientes/${row.id}`} title="Ver cliente" aria-label={`Ver ${row.name}`}><Eye size={18} /></Link>
                {row.phone ? <a href={`tel:${row.phone.replace(/\D/g, '')}`} title={`Ligar para ${row.name}`} aria-label={`Ligar para ${row.name}`}><Phone size={17} /></a> : null}
                <div className="customer-more"><button type="button" title="Mais ações" aria-label={`Mais ações para ${row.name}`}
                  aria-expanded={openMenu === row.id} onClick={() => setOpenMenu(openMenu === row.id ? null : row.id)}><MoreVertical size={18} /></button>
                  {openMenu === row.id && <div className="customer-more-menu">
                    <Link to={`/app/clientes/${row.id}`} onClick={() => setOpenMenu(null)}>Ver ficha</Link>
                    {row.can_manage && <Link to={`/app/cobrancas/ocorrencias/novo?customer_id=${row.id}`} onClick={() => setOpenMenu(null)}>Registrar ocorrência</Link>}
                  </div>}
                </div>
              </div></td>
            </tr>)}
            {!loading && rows.length === 0 && <tr><td colSpan={10} className="customer-empty">Nenhum cliente encontrado com esses filtros.</td></tr>}
            {loading && <tr><td colSpan={10} className="customer-empty">Buscando clientes...</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="customer-results-footer">
        <span>Mostrando {first} a {last} de {total} registros{selected.length ? ` · ${selected.length} selecionado(s)` : ''}</span>
        <div className="customer-pages">
          <button type="button" aria-label="Página anterior" disabled={page === 1} onClick={() => setPage(page - 1)}><ChevronLeft size={18} /></button>
          {Array.from({ length: Math.min(5, pages) }, (_, index) => {
            const number = Math.max(1, Math.min(page - 2, pages - 4)) + index
            return <button type="button" key={number} className={page === number ? 'active' : ''}
              aria-label={`Página ${number}`} aria-current={page === number ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>
          })}
          <button type="button" aria-label="Próxima página" disabled={page >= pages} onClick={() => setPage(page + 1)}><ChevronRight size={18} /></button>
        </div>
      </div>
    </section>}
  </div>
}
