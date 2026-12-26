import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, CreditCard, Plus, RefreshCw } from 'lucide-react'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { EmptyState, ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { downloadCsv, fetchAll, get, post, type Paged, type RecordItem } from '../../servicos/api'
import { useAuth } from '../../app/ContextoAutenticacao'
import { AgreementSchedule, frequencies, Proposal } from './PropostaAcordo'
import { NegotiationCustomerPicker } from './SeletorClienteNegociacao'
import { AgreementPix, PixQuery } from './InstrumentosPix'
import { CampaignNote, Comparison, LimitsSummary, TitleBreakdown, type Applied, type Limits, type Scenario } from './ApoioSimulacao'

type TitleSelection = {
  customer: { id: string; name: string }
  titles: { id: string; number: string; balance: string; due_date: string; contract?: string; creditor?: string; unavailable: string }[]
}

export type Simulation = {
  original: string
  fine: string
  interest: string
  fees: string
  updated: string
  discount: string
  campaigns?: Applied[]
  titles: {
    receivable_id: string
    number: string
    balance: string
    days_late: number
    fine: string
    interest: string
    fees: string
    updated: string
    discount: string
    net: string
  }[]
  total: string
  down_payment: string
  requires_approval: boolean
  policy: string
  schedule: { number: number; due_date: string; amount: string; paid?: string }[]
}
const brl = (value: unknown) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0))
const statusName: Record<string, string> = {
  draft: 'Rascunho',
  pending_approval: 'Aguardando aprovação',
  counter_offer: 'Contraproposta',
  cancelled: 'Cancelada',
  approved: 'Aprovada',
  rejected: 'Rejeitada',
  accepted: 'Aceita',
  active: 'Ativo',
  paid: 'Quitado',
  pending: 'Pendente',
  confirmed: 'Confirmado',
  reversed: 'Estornado',
  broken: 'Quebrado',
}
const defaultReasons: Record<string, string> = {
  desemprego: 'Desemprego',
  reducao_renda: 'Redução de renda',
  doenca: 'Doença',
  esquecimento: 'Esquecimento',
  discordancia: 'Discorda da dívida',
  outro: 'Outro',
}
const breakReasons: Record<string, string> = {
  atraso_parcela: 'Atraso de parcela',
  desistencia: 'Desistência do cliente',
  renegociacao: 'Renegociação',
  outro: 'Outro',
}

type Payload = {
  customer_id: string
  receivable_ids: string[]
  discount_pct: string
  down_payment: string
  installments: number
  first_due: string
  frequency: string
  default_reason: string
  component_discounts: Record<string, string>
  calc_date?: string
}
const over = (value: string, limit?: number) => limit !== undefined && Number(value) > limit
const Excess = ({ show, text }: { show: boolean; text: string }) =>
  show ? <small role="alert">{text}</small> : null

export function FinancePage({ section }: { section: 'negotiations' | 'agreements' | 'payments' }) {
  const base = {
    negotiations: '/app/negociacoes',
    agreements: '/app/acordos',
    payments: '/app/pagamentos',
  }[section]
  const title = { negotiations: 'Negociações', agreements: 'Acordos', payments: 'Pagamentos' }[
    section
  ]
  const location = useLocation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { user } = useAuth()
  const suffix = location.pathname.slice(base.length).split('/').filter(Boolean)
  const mode = suffix[0] === 'nova' ? 'create' : suffix.length ? 'detail' : 'list'
  const [items, setItems] = useState<RecordItem[]>([])
  const [detail, setDetail] = useState<RecordItem | null>(null)
  const [customers, setCustomers] = useState<RecordItem[]>([])
  const [selection, setSelection] = useState<TitleSelection | null>(null)
  const [titlesRevision, setTitlesRevision] = useState(0)
  const [agreements, setAgreements] = useState<RecordItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [customerId, setCustomerId] = useState(params.get('customer_id') || '')
  const [selected, setSelected] = useState<string[]>(() => params.get('titles')?.split(',') || [])
  const [limits, setLimits] = useState<Limits | null>(null)
  const [scenarios, setScenarios] = useState<Scenario<Payload>[]>([])
  const [discount, setDiscount] = useState('0')
  const [down, setDown] = useState('0')
  const [itemDiscounts, setItemDiscounts] = useState<Record<string, string>>({})
  const [calcDate, setCalcDate] = useState('')
  const [installments, setInstallments] = useState('3')
  const [frequency, setFrequency] = useState('mensal')
  const [defaultReason, setDefaultReason] = useState('')
  const [breakReason, setBreakReason] = useState('atraso_parcela')
  const [breakNote, setBreakNote] = useState('')
  const [due, setDue] = useState(new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10))
  const [simulation, setSimulation] = useState<Simulation | null>(null)
  const [agreementId, setAgreementId] = useState('')
  const [installment, setInstallment] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('pix')
  const [busy, setBusy] = useState(false)
  const creating = mode === 'create' && section === 'negotiations'
  const changeCustomer = (id: string) => {
    setCustomerId(id)
    setSelection(null)
    setError('')
    setSelected([])
    setSimulation(null)
    setScenarios([])
  }
  const chosenIds = selected.filter((id) => selection?.titles.some((t) => t.id === id))
  const chosenKey = [...chosenIds].sort().join(',')
  useEffect(() => {
    setLimits(null)
    if (!creating || !chosenKey) return
    let active = true
    const query = chosenKey.split(',').map((id) => `ids=${encodeURIComponent(id)}`).join('&')
    get<Limits>(`/customers/${encodeURIComponent(customerId)}/negotiation-limits?${query}${calcDate ? `&calc_date=${calcDate}` : ''}`)
      .then((data) => { if (active) setLimits(data) })
      .catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [chosenKey, customerId, creating, titlesRevision, calcDate])
  useEffect(() => {
    if (!creating || !customerId) return
    let active = true
    get<TitleSelection>(`/customers/${encodeURIComponent(customerId)}/negotiation-titles`)
      .then((data) => {
        if (!active) return
        setSelection(data)
        const available = new Set(data.titles.filter((t) => !t.unavailable).map((t) => t.id))
        setSelected((current) => current.filter((id) => available.has(id)))
      })
      .catch((err) => { if (active) { setSelection(null); setSelected([]); setError(err.message) } })
    return () => { active = false }
  }, [customerId, creating, titlesRevision])
  useEffect(() => {
    if (creating) { setLoading(false); return }
    let active = true
    setLoading(true)
    setError('')
    Promise.all([
      get<Paged<RecordItem>>(`/${section}?size=100`),
      get<Paged<RecordItem>>('/customers?size=100'),
      get<Paged<RecordItem>>('/agreements?size=100'),
    ])
      .then(([data, c, a]) => {
        if (!active) return
        setItems(data.items)
        setCustomers(c.items)
        setAgreements(a.items)
      })
      .catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [section, refresh, creating])
  useEffect(() => {
    if (mode === 'detail')
      get<RecordItem>(`/${section}/${suffix[0]}`)
        .then(setDetail)
        .catch((err) => setError(err.message))
    else setDetail(null)
  }, [location.pathname, refresh])
  const name = (id: unknown) => String(customers.find((c) => c.id === id)?.name || id || '—')
  const reload = () => setRefresh((v) => v + 1)
  const run = async (path: string, body: unknown = {}) => {
    setBusy(true)
    setError('')
    try {
      await post(path, body)
      setMessage('Ação concluída e registrada.')
      reload()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const payload: Payload = {
    customer_id: customerId,
    receivable_ids: selected,
    discount_pct: discount,
    down_payment: down,
    installments: Number(installments),
    first_due: due,
    frequency,
    default_reason: defaultReason,
    component_discounts: Object.fromEntries(
      Object.entries(itemDiscounts).filter(([, value]) => Number(value) > 0),
    ),
    ...(calcDate && { calc_date: calcDate }),
  }
  // muda quando a seleção, a data-base ou a regra do credor mudam
  const scenarioKey = JSON.stringify([chosenKey, calcDate, limits])
  const applyScenario = (saved: Payload) => {
    setDiscount(saved.discount_pct)
    setDown(saved.down_payment)
    setInstallments(String(saved.installments))
    setDue(saved.first_due)
    setFrequency(saved.frequency)
    setItemDiscounts(saved.component_discounts)
    setDefaultReason(saved.default_reason)
    void simulate(saved)
  }
  const simulate = async (body: Payload = payload) => {
    setBusy(true)
    setError('')
    try {
      setSimulation(await post<Simulation>('/negotiations/simulate', body))
    } catch (err) {
      setSimulation(null)
      setTitlesRevision((value) => value + 1)
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const saveNegotiation = async () => {
    setBusy(true)
    setError('')
    try {
      const created = await post<RecordItem>('/negotiations', payload)
      navigate(`${base}/${created.id}`)
      reload()
    } catch (err) {
      setSimulation(null)
      setTitlesRevision((value) => value + 1)
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  // o que veio no link vale até o usuário escolher outro
  const chosenAgreement = agreementId || params.get('agreement_id') || ''
  const chosenInstallment = installment ?? params.get('installment') ?? ''
  const openParts = (
    (agreements.find((a) => a.id === chosenAgreement)?.schedule || []) as Simulation['schedule']
  ).filter((p) => Number(p.paid) < Number(p.amount))
  const createPayment = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await post('/payments', {
        agreement_id: chosenAgreement,
        amount,
        method,
        ...(chosenInstallment && { installment: Number(chosenInstallment) }),
      })
      setMessage('Pagamento demonstrativo registrado. Aguarda confirmação de supervisor.')
      setAgreementId('')
      setInstallment('')
      setAmount('')
      reload()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const supervisor = ['admin', 'supervisor'].includes(user?.role || '')
  const exportData = async () => {
    try {
      downloadCsv(`${section}.csv`, await fetchAll<RecordItem>(`/${section}`))
    } catch (err) {
      setError((err as Error).message)
    }
  }
  if (loading) return <LoadingState />
  const maxDiscount = limits
    ? Math.min(...(['principal', 'fine', 'interest', 'fees'] as const).map((c) => Number(limits[`max_discount_${c}`])))
    : undefined
  const maxInstallments = limits ? Number(limits.max_installments) : undefined
  if (mode === 'create' && section === 'negotiations')
    return (
      <>
        <PageHeader
          eyebrow="FINANCEIRO / NEGOCIAÇÃO"
          title="Nova negociação"
          description="Selecione títulos e simule condições com as regras do servidor."
          actions={
            params.get('de') === 'ficha' ? (
              <button type="button" className="secondary-button" onClick={() => navigate(-1)}>
                <ArrowLeft size={16} /> Voltar à ficha
              </button>
            ) : (
              <Link className="secondary-button" to={base}>
                <ArrowLeft size={16} /> Voltar
              </Link>
            )
          }
        />
        <div className="finance-create">
          <fieldset className="panel" disabled={busy} style={{ minWidth: 0, margin: 0 }}>
            {customerId ? <div className="inline-actions">
              <strong>{selection?.customer.name || (error ? 'Cliente indisponível' : 'Carregando cliente…')}</strong>
              <button type="button" className="secondary-button" onClick={() => changeCustomer('')}>Trocar cliente</button>
            </div> : <NegotiationCustomerPicker onChoose={changeCustomer} />}
            <div className="form-grid">
              <label>
                Desconto (%){maxDiscount !== undefined && ` · até ${maxDiscount}%`}
                <input
                  type="number"
                  min="0"
                  max={maxDiscount ?? 100}
                  aria-invalid={over(discount, maxDiscount)}
                  step="0.01"
                  value={discount}
                  onChange={(e) => {
                    setDiscount(e.target.value)
                    setSimulation(null)
                  }}
                />
                <Excess show={over(discount, maxDiscount)} text={`Acima do teto do credor (${maxDiscount}%).`} />
              </label>
              <label>
                Entrada (R$)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={down}
                  onChange={(e) => {
                    setDown(e.target.value)
                    setSimulation(null)
                  }}
                />
              </label>
              <label>
                Parcelas (1 = à vista){maxInstallments && ` · até ${maxInstallments}`}
                <input
                  type="number"
                  min="1"
                  max={maxInstallments}
                  aria-invalid={over(installments, maxInstallments)}
                  value={installments}
                  onChange={(e) => {
                    setInstallments(e.target.value)
                    setSimulation(null)
                  }}
                />
                <Excess show={over(installments, maxInstallments)} text={`O credor permite até ${maxInstallments} parcelas.`} />
              </label>
              <label>
                Primeiro vencimento
                <input
                  type="date"
                  value={due}
                  onChange={(e) => {
                    setDue(e.target.value)
                    setSimulation(null)
                  }}
                />
              </label>
              <label>
                Periodicidade
                <select
                  value={frequency}
                  onChange={(e) => {
                    setFrequency(e.target.value)
                    setSimulation(null)
                  }}
                >
                  {Object.entries(frequencies).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Data do cálculo (vazio = hoje)
                <input
                  type="date"
                  value={calcDate}
                  onChange={(e) => {
                    setCalcDate(e.target.value)
                    setSimulation(null)
                  }}
                />
              </label>
              {Object.entries({
                principal: 'principal',
                fine: 'multa',
                interest: 'juros',
                fees: 'honorários',
              }).map(([key, label]) => (
                <label key={key}>
                  Desconto em {label} (%)
                  {limits && ` · até ${Number(limits[`max_discount_${key}` as keyof Limits])}%`}
                  <input
                    type="number"
                    min="0"
                    max={limits ? Number(limits[`max_discount_${key}` as keyof Limits]) : 100}
                    step="0.01"
                    value={itemDiscounts[key] || ''}
                    onChange={(e) => {
                      setItemDiscounts({ ...itemDiscounts, [key]: e.target.value })
                      setSimulation(null)
                    }}
                  />
                  <Excess
                    show={over(itemDiscounts[key] || '', limits ? Number(limits[`max_discount_${key}` as keyof Limits]) : undefined)}
                    text="Acima do teto do credor."
                  />
                </label>
              ))}
              <label>
                Motivo da inadimplência
                <select value={defaultReason} onChange={(e) => setDefaultReason(e.target.value)}>
                  <option value="">Não informado</option>
                  {Object.entries(defaultReasons).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <h3>Títulos do cliente</h3>
            {selection?.titles.length === 0 && <p>Nenhum título cadastrado para este cliente.</p>}
            <div className="selection-list">
              {selection?.titles.map((t) => (
                  <label key={t.id}>
                    <input
                      type="checkbox"
                      disabled={Boolean(t.unavailable)}
                      checked={selected.includes(t.id)}
                      onChange={(e) => {
                        setSelected(
                          e.target.checked
                            ? [...selected, t.id]
                            : selected.filter((id) => id !== t.id),
                        )
                        setSimulation(null)
                      }}
                    />
                    <span>
                      {String(t.number)} · Venc. {String(t.due_date)}
                      {t.contract && ` · Contrato ${t.contract}`}{t.creditor && ` · ${t.creditor}`}
                      {t.unavailable && ` · ${t.unavailable}`}
                    </span>
                    <strong>{brl(t.balance)}</strong>
                  </label>
                ))}
            </div>
            {limits && <LimitsSummary limits={limits} calcDate={calcDate || new Date().toLocaleDateString('sv-SE')} />}
            {limits && <CampaignNote campaigns={limits.campaigns}
              numbers={Object.fromEntries((selection?.titles ?? []).map((t) => [t.id, String(t.number)]))} />}
            <div className="form-actions">
              <button
                className="secondary-button"
                onClick={() => {
                  setSelected([])
                  setSimulation(null)
                  setDiscount('0')
                  setDown('0')
                  setItemDiscounts({})
                  setCalcDate('')
                }}
              >
                Limpar
              </button>
              <button
                className="primary-button"
                disabled={busy || !customerId || !selected.length}
                onClick={() => void simulate()}
              >
                Simular proposta
              </button>
            </div>
          </fieldset>
          <div className="panel simulation-panel">
            <div className="eyebrow">SIMULAÇÃO OFICIAL</div>
            <h2>Condições da proposta</h2>
            {simulation ? (
              <>
                <div className="simulation-values">
                  <div>
                    <span>Saldo original</span>
                    <strong>{brl(simulation.original)}</strong>
                  </div>
                  {Number(simulation.updated) > Number(simulation.original) && (
                    <>
                      <div>
                        <span>Multa + juros</span>
                        <strong>{brl(Number(simulation.fine) + Number(simulation.interest))}</strong>
                      </div>
                      <div>
                        <span>Honorários</span>
                        <strong>{brl(simulation.fees)}</strong>
                      </div>
                      <div>
                        <span>Valor atualizado</span>
                        <strong>{brl(simulation.updated)}</strong>
                      </div>
                    </>
                  )}
                  <div>
                    <span>Desconto</span>
                    <strong>{brl(simulation.discount)}</strong>
                  </div>
                  <div className="total">
                    <span>Valor final</span>
                    <strong>{brl(simulation.total)}</strong>
                  </div>
                </div>
                <h3>Cálculo por título</h3>
                <TitleBreakdown simulation={simulation} />
                <p>{simulation.policy}</p>
                {simulation.requires_approval && (
                  <div className="warning-banner">
                    Desconto extraordinário: requer aprovação de supervisor.
                  </div>
                )}
                <h3>Cronograma</h3>
                {simulation.schedule.map((row) => (
                  <div className="schedule-row" key={row.number}>
                    <span>
                      {row.number === 0 ? 'Entrada' : `Parcela ${row.number}`} · {row.due_date}
                    </span>
                    <strong>{brl(row.amount)}</strong>
                  </div>
                ))}
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setScenarios((list) => [...list.slice(-1), { key: scenarioKey, payload, simulation }])}
                >
                  Guardar para comparar
                </button>
                <button
                  className="primary-button full"
                  disabled={busy}
                  onClick={() => void saveNegotiation()}
                >
                  Salvar negociação
                </button>
              </>
            ) : (
              <div className="state-panel">Execute a simulação para ver o cronograma e salvar.</div>
            )}
            <Comparison scenarios={scenarios} currentKey={scenarioKey} busy={busy} onUse={applyScenario} />
          </div>
        </div>
        {error && <ErrorState message={error} />}
      </>
    )
  if (mode === 'detail' && detail)
    return (
      <>
        <PageHeader
          eyebrow="FINANCEIRO / DETALHES"
          title={
            section === 'agreements'
              ? String(detail.number)
              : section === 'negotiations'
                ? `Negociação ${detail.id.slice(0, 8)}`
                : `Pagamento ${detail.id.slice(0, 8)}`
          }
          description={`${name(detail.customer_id)} · ${statusName[String(detail.status)] || String(detail.status)}`}
          actions={
            <Link className="secondary-button" to={base}>
              <ArrowLeft size={16} /> Voltar
            </Link>
          }
        />
        {message && <div className="success-banner">{message}</div>}
        {error && <ErrorState message={error} />}
        <div className="panel detail-grid">
          <div>
            <span>Cliente</span>
            <strong>{name(detail.customer_id)}</strong>
          </div>
          <div>
            <span>Valor</span>
            <strong>{brl(detail.total || detail.amount)}</strong>
          </div>
          <div>
            <span>Status</span>
            <strong>{statusName[String(detail.status)] || String(detail.status)}</strong>
          </div>
          <div>
            <span>Saldo</span>
            <strong>{brl(detail.balance)}</strong>
          </div>
        </div>
        {section === 'negotiations' && (
          <div className="panel no-print">
            <h2>Decisão</h2>
            <p>{String(detail.policy)}</p>
            <div className="inline-actions">
              {detail.status === 'pending_approval' && supervisor && (
                <>
                  <button
                    className="primary-button"
                    disabled={busy}
                    onClick={() => void run(`/negotiations/${detail.id}/approve`)}
                  >
                    Aprovar
                  </button>
                  <button
                    className="danger-button"
                    disabled={busy}
                    onClick={() => {
                      const reason = window.prompt('Motivo da rejeição')
                      if (reason) void run(`/negotiations/${detail.id}/reject`, { reason })
                    }}
                  >
                    Rejeitar
                  </button>
                </>
              )}
              {['draft', 'approved', 'counter_offer'].includes(String(detail.status)) && (
                <button
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void run(`/negotiations/${detail.id}/accept`)}
                >
                  Registrar aceite e criar acordo
                </button>
              )}
              {Boolean(detail.agreement_id) && (
                <Link className="secondary-button" to={`/app/acordos/${detail.agreement_id}`}>
                  Ver acordo
                </Link>
              )}
            </div>
          </div>
        )}
        {section === 'negotiations' && (
          <Proposal
            key={detail.id}
            detail={detail}
            supervisor={supervisor}
            busy={busy}
            run={run}
            statusName={statusName}
          />
        )}
        {section === 'agreements' && (
          <div className="panel">
            <h2>Parcelas</h2>
            <AgreementSchedule
              key={detail.id}
              detail={detail}
              supervisor={supervisor}
              busy={busy}
              run={run}
            />
            <div className="inline-actions">
              {detail.status === 'active' && (
                <Link className="primary-button" to={`/app/pagamentos?agreement_id=${detail.id}`}>
                  Registrar pagamento
                </Link>
              )}
              <Link className="secondary-button" to={`/app/negociacoes/${detail.negotiation_id}`}>
                Ver negociação
              </Link>
            </div>
            {detail.status === 'broken' && (
              <div className="warning-banner">
                Acordo quebrado: {breakReasons[String(detail.break_reason)] || String(detail.break_reason)}
                {detail.break_note ? ` · ${String(detail.break_note)}` : ''}. Os títulos voltaram ao saldo
                original, descontado o que já foi pago.
              </div>
            )}
            {detail.status === 'active' && (
              <div className="form-grid" style={{ marginTop: 18 }}>
                <label>
                  Motivo da quebra
                  <select value={breakReason} onChange={(e) => setBreakReason(e.target.value)}>
                    {Object.entries(breakReasons).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Observação
                  <input value={breakNote} maxLength={500} onChange={(e) => setBreakNote(e.target.value)} />
                </label>
                <div className="form-actions">
                  <button
                    className="danger-button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Quebrar o acordo? Os títulos voltam a ficar em aberto.'))
                        void run(`/agreements/${detail.id}/break`, { reason: breakReason, note: breakNote })
                    }}
                  >
                    Quebrar acordo
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
        {section === 'agreements' && <AgreementPix key={detail.id} agreement={detail} onChanged={reload} />}
        {section === 'payments' && (
          <div className="panel">
            <h2>Pagamento demonstrativo</h2>
            <p>Nenhuma transação bancária real foi executada.</p>
            <p>
              {detail.origin === 'pix_simulado'
                ? `Origem: Pix simulado ${String(detail.reference)}, conciliado a partir do retorno do provedor.`
                : 'Origem: lançamento interno, registrado por um usuário. Não veio de um instrumento de cobrança.'}
            </p>
            <div className="inline-actions">
              {detail.status === 'pending' && supervisor && (
                <button
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void run(`/payments/${detail.id}/confirm`)}
                >
                  <Check size={16} /> Confirmar
                </button>
              )}
              {detail.status === 'confirmed' && supervisor && (
                <button
                  className="danger-button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm('Estornar pagamento demonstrativo?'))
                      void run(`/payments/${detail.id}/reverse`)
                  }}
                >
                  Estornar
                </button>
              )}
            </div>
          </div>
        )}
      </>
    )
  return (
    <>
      <PageHeader
        eyebrow="FINANCEIRO / OPERAÇÃO"
        title={title}
        description={
          section === 'payments'
            ? 'Registros demonstrativos. Não há movimentação bancária real.'
            : 'Acompanhe o ciclo financeiro com rastreabilidade.'
        }
        actions={
          <>
            <button className="secondary-button" onClick={reload}>
              <RefreshCw size={16} /> Atualizar
            </button>
            <button className="secondary-button" onClick={() => void exportData()}>
              Exportar CSV
            </button>
            {section === 'negotiations' && (
              <Link className="primary-button" to={`${base}/nova`}>
                <Plus size={16} /> Nova negociação
              </Link>
            )}
          </>
        }
      />
      {message && <div className="success-banner">{message}</div>}
      {error && <ErrorState message={error} />}{' '}
      {section === 'payments' && (
        <form className="panel payment-form" onSubmit={createPayment}>
          <div className="panel-heading">
            <h2>
              <CreditCard size={20} /> Registrar pagamento demonstrativo
            </h2>
          </div>
          <div className="form-grid">
            <label>
              Acordo
              <select
                required
                value={chosenAgreement}
                onChange={(e) => {
                  setAgreementId(e.target.value)
                  setInstallment('')
                }}
              >
                <option value="">Selecione...</option>
                {agreements
                  .filter((a) => a.status === 'active')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {String(a.number)} · {name(a.customer_id)} · saldo {brl(a.balance)}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Valor
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
            <label>
              Parcela
              <select value={chosenInstallment} onChange={(e) => setInstallment(e.target.value)}>
                <option value="">Seguir a ordem</option>
                {openParts.map((p) => (
                  <option key={p.number} value={p.number}>
                    {p.number === 0 ? 'Entrada' : `Parcela ${p.number}`} · em aberto{' '}
                    {brl(Number(p.amount) - Number(p.paid))}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Método
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="pix">Pix</option>
                <option value="boleto">Boleto</option>
                <option value="transferencia">Transferência</option>
                <option value="cartao">Cartão</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="outro">Outro</option>
              </select>
            </label>
          </div>
          <button className="primary-button" disabled={busy}>
            Registrar pagamento
          </button>
        </form>
      )}
      {section === 'payments' && <PixQuery />}
      <div className="panel table-panel">
        {items.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Identificador</th>
                  <th>Cliente</th>
                  <th>Valor</th>
                  <th>Status</th>
                  <th>Data</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} onClick={() => navigate(`${base}/${item.id}`)}>
                    <td>{String(item.number || item.id.slice(0, 8))}</td>
                    <td>{name(item.customer_id)}</td>
                    <td>{brl(item.total || item.amount)}</td>
                    <td>
                      <span className="pill">
                        {statusName[String(item.status)] || String(item.status)}
                      </span>
                    </td>
                    <td>{new Date(String(item.created_at)).toLocaleDateString('pt-BR')}</td>
                    <td>
                      <Link to={`${base}/${item.id}`} onClick={(e) => e.stopPropagation()}>
                        Visualizar
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  )
}
