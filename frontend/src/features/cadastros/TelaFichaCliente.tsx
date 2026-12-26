import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeft, ArrowRightLeft, Bot, CalendarDays, ChevronDown, ClipboardList,
  Clock3, Coins, CreditCard, Download, FileText, Handshake, LayoutGrid,
  Mail, MessageCircle, Paperclip, Pencil, Phone, Plus, Tags, UserRound, X,
} from 'lucide-react'
import { ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { downloadCsv, get, patch, post, type RecordItem, type User } from '../../servicos/api'
import { useAuth } from '../../app/ContextoAutenticacao'
import { qualificationLabels, stageLabels, tagSuggestions } from './classificacao'
import { AttendancePanel } from '../cobrancas/PainelAtendimento'
import { Timeline } from './LinhaDoTempo'
import { MessagesPanel, type Message } from './PainelMensagens'
import { InstrumentList, type Instrument } from '../financeiro/InstrumentosPix'
import { Suspension, type SuspensionData } from './Suspensao'
import { ContactList, ReferenceList, usablePhones, type Contact, type Reference } from './PainelContatos'

type CustomerRecord = {
  customer: RecordItem
  portfolio: { id: string; name: string } | null
  creditor: { id: string; name: string; payment_instructions: string } | null
  can_manage: boolean
  contracts: RecordItem[]
  receivables: RecordItem[]
  agreements: RecordItem[]
  payments: RecordItem[]
  occurrences: RecordItem[]
  messages: Message[]
  payment_instruments: Instrument[]
  summary: {
    balance: string; paid: string; total: string
    due_date: string | null; delay_days: number; status: string; stage: string
  }
}

type Tab = 'overview' | 'registration' | 'contracts' | 'agreements' | 'occurrences' | 'messages' | 'documents'

const tabs: { key: Tab; label: string; icon: typeof UserRound }[] = [
  { key: 'overview', label: 'Visão Geral', icon: LayoutGrid },
  { key: 'registration', label: 'Cadastro', icon: UserRound },
  { key: 'contracts', label: 'Contratos / Débitos', icon: FileText },
  { key: 'agreements', label: 'Acordos', icon: Handshake },
  { key: 'occurrences', label: 'Ocorrências', icon: MessageCircle },
  { key: 'messages', label: 'Mensagens', icon: Mail },
  { key: 'documents', label: 'Documentos', icon: Paperclip },
]

const statusLabel: Record<string, string> = {
  overdue: 'Em atraso', due_today: 'Vence hoje', collection: 'Em cobrança',
  agreement: 'Acordo ativo', paid: 'Quitado', no_debt: 'Sem débitos',
  open: 'Em aberto', in_agreement: 'Em acordo', active: 'Ativo',
  confirmed: 'Confirmado', reversed: 'Estornado', inactive: 'Inativo',
}
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const money = (value: unknown) => currency.format(Number(value || 0))
const text = (value: unknown) => String(value || '—')
const date = (value: unknown) => {
  if (!value) return '—'
  const parsed = new Date(String(value).slice(0, 10) + 'T12:00:00')
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleDateString('pt-BR')
}
const document = (value: unknown) => {
  const digits = String(value || '').replace(/\D/g, '')
  if (digits.length === 11) return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  if (digits.length === 14) return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  return text(value)
}

function Panel({ title, icon: Icon, action, children, className = '' }: {
  title: string; icon: typeof UserRound; action?: ReactNode
  children: ReactNode; className?: string
}) {
  return <section className={`customer-record-panel ${className}`}>
    <div className="customer-record-panel-heading"><h2><Icon size={21} /> {title}</h2>{action}</div>
    {children}
  </section>
}

export function CustomerRecordPage({ id }: { id: string }) {
  const { user } = useAuth()
  const [record, setRecord] = useState<CustomerRecord | null>(null)
  const [operators, setOperators] = useState<User[]>([])
  const [tab, setTab] = useState<Tab>('overview')
  const [showTransfer, setShowTransfer] = useState(false)
  const [editingClass, setEditingClass] = useState(false)
  const [stage, setStage] = useState('')
  const [qualification, setQualification] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState('')
  const [operatorId, setOperatorId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const location = useLocation()
  const navigate = useNavigate()
  const returned = new URLSearchParams(location.search).get('titulos')?.split(',') || []
  const [picked, setPicked] = useState<string[]>(returned)
  const [unavailable, setUnavailable] = useState<Record<string, string> | null>(null)
  const simulateButton = useRef<HTMLButtonElement>(null)
  const origin = new URLSearchParams(location.search).get('origem') || 'pesquisa'

  useEffect(() => {
    const query = new URLSearchParams(location.search)
    setTab((query.get('aba') as Tab) || 'overview')
    setPicked(query.get('titulos')?.split(',') || [])
    // só zera ao trocar de cliente: recarregar a ficha não pode derrubar o cronômetro
    setRecord(null)
    setMessage(location.state?.message || '')
    setShowTransfer(false)
  }, [id])

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    get<CustomerRecord>(`/customers/${id}/record`)
      .then((data) => {
        if (!active) return
        setRecord(data)
        setOperatorId(String(data.customer.operator_id || ''))
      })
      .catch((reason) => { if (active) setError((reason as Error).message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [id, refresh])

  useEffect(() => {
    if (!record?.can_manage) return
    get<User[]>(`/operators?customer_id=${encodeURIComponent(id)}`)
      .then(setOperators)
      .catch(() => setOperators([]))
  }, [id, record?.can_manage])

  useEffect(() => {
    setUnavailable(null)
    if (tab !== 'contracts' || !record?.can_manage) return
    let active = true
    get<{ titles: { id: string; unavailable: string }[] }>(`/customers/${id}/negotiation-titles`)
      .then((data) => { if (active) setUnavailable(Object.fromEntries(data.titles.map((t) => [t.id, t.unavailable]))) })
      .catch((reason) => { if (active) setError((reason as Error).message) })
    return () => { active = false }
  }, [id, tab, record])

  // voltando da simulação, o foco retorna ao botão assim que ele habilita
  useEffect(() => {
    if (returned.length && unavailable) simulateButton.current?.focus()
  }, [unavailable])

  const simulateSelection = (ids: string[]) => {
    // grava aba e seleção no histórico: "Voltar" reabre a ficha neste ponto
    const query = new URLSearchParams(location.search)
    query.set('aba', 'contracts')
    query.set('titulos', ids.join(','))
    navigate(`${location.pathname}?${query}`, { replace: true })
    navigate(`/app/negociacoes/nova?${new URLSearchParams({ customer_id: id, titles: ids.join(','), de: 'ficha' })}`)
  }

  const startClassification = () => {
    setStage(String(record?.customer.stage || ''))
    setQualification(String(record?.customer.qualification || ''))
    setTags(Array.isArray(record?.customer.tags) ? record.customer.tags.map(String) : [])
    setTagInput('')
    setEditingClass(true)
  }

  const addTag = (value: string) => {
    const tag = value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR')
    if (tag && !tags.includes(tag)) setTags([...tags, tag])
    setTagInput('')
  }

  const saveClassification = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await patch(`/customers/${id}`, { data: { stage, qualification, tags } })
      setMessage('Classificação atualizada.')
      setEditingClass(false)
      setRefresh((value) => value + 1)
    } catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }

  const transfer = async (event: FormEvent) => {
    event.preventDefault()
    if (!operatorId) return
    setBusy(true)
    setError('')
    try {
      await post(`/customers/${id}/transfer`, { operator_id: operatorId })
      setMessage('Ficha atribuída ao operador selecionado.')
      setShowTransfer(false)
      setRefresh((value) => value + 1)
    } catch (reason) { setError((reason as Error).message) }
    finally { setBusy(false) }
  }

  if (loading && !record) return <LoadingState />
  if (!record) return <ErrorState message={error || 'Cliente não encontrado.'} />

  const { customer, summary, contracts, receivables, agreements, payments, occurrences, messages } = record
  const firstContract = contracts[0]
  const initials = String(customer.name || 'C').split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
  const contacts = (customer.contacts || []) as Contact[]
  const phones = usablePhones(contacts)
  const whatsappNumber = phones.find((item) => item.whatsapp)?.value || String(customer.phone || '')
  const phoneDigits = whatsappNumber.replace(/\D/g, '')
  const whatsappLink = phoneDigits ? `https://wa.me/55${phoneDigits.replace(/^55/, '')}` : undefined
  const status = statusLabel[summary.status] || summary.status
  const manage = record.can_manage
  const show = (section: Tab) => tab === 'overview' || tab === section
  const selecting = tab === 'contracts' && manage
  const chosen = receivables.filter((title) => picked.includes(title.id) && unavailable?.[title.id] === '')

  return <div className="customer-record-page">
    <div className="customer-record-title">
      <Link to="/app/clientes" aria-label="Voltar à pesquisa"><ArrowLeft size={22} /></Link>
      <div><h1>Ficha de Atendimento</h1><p>Visualize os dados do cliente, contratos, ocorrências e registre o atendimento.</p></div>
    </div>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {message && <div className="success-banner" role="status">{message}</div>}

    <div className="customer-record-top">
      <section className="customer-record-hero">
        <div className="customer-record-avatar">{initials}</div>
        <div className="customer-record-identity">
          <h2>{text(customer.name)}</h2>
          <p>{String(customer.kind) === 'company' ? 'CNPJ' : 'CPF'}: {document(customer.document)}</p>
          <p>Contrato: {text(firstContract?.number)}</p>
          <p>Credor: <span className="customer-record-chip">{record.creditor?.name || 'Não informado'}</span></p>
          <p>Estágio: <span className="customer-record-chip">{stageLabels[summary.stage] || summary.stage}</span></p>
        </div>
        <div className="customer-record-metrics">
          <div><Clock3 size={22} /><span>Tempo de atraso</span><strong className={summary.delay_days ? 'late' : ''}>{summary.delay_days ? `${summary.delay_days} dias` : '—'}</strong></div>
          <div><Coins size={23} /><span>Valor em aberto</span><strong>{money(summary.balance)}</strong></div>
          <div><FileText size={22} /><span>Situação</span><strong className={`customer-record-status ${summary.status}`}>{status}</strong></div>
        </div>
      </section>
      <section className="customer-record-actions" aria-label="Ações do cliente">
        <div className="customer-record-action-row">
          {manage && customer.email ? <a className="customer-record-action primary" href={`mailto:${customer.email}`}><Mail size={19} /> E-mail</a> : <button disabled title="Contato indisponível para esta ficha"><Mail size={19} /> E-mail</button>}
          {manage && whatsappLink ? <a className="customer-record-action whatsapp" href={whatsappLink} target="_blank" rel="noreferrer"><MessageCircle size={19} /> WhatsApp</a> : <button disabled title="Contato indisponível para esta ficha"><MessageCircle size={19} /> WhatsApp</button>}
          {manage && <button onClick={() => setShowTransfer(!showTransfer)}><ArrowRightLeft size={19} /> Passar Ficha</button>}
        </div>
        {showTransfer && <form className="customer-record-transfer" onSubmit={transfer}>
          <label>Operador responsável
            <select value={operatorId} onChange={(event) => setOperatorId(event.target.value)} required>
              <option value="">Selecione um operador</option>
              {operators.map((operator) => <option key={operator.id} value={operator.id}>{operator.name}</option>)}
            </select>
          </label>
          <button className="primary-button" disabled={busy || !operatorId || operatorId === customer.operator_id}>Confirmar transferência</button>
        </form>}
        <button className="customer-record-ai-toggle" onClick={() => setTab('overview')}><Bot size={21} /> Agente de IA <ChevronDown size={17} /></button>
      </section>
    </div>

    {user?.role !== 'operator' ? (
      <Suspension key={`susp-${id}`} customerId={id} suspension={customer.suspension as SuspensionData | undefined}
        suspended={summary.stage === 'suspenso'} onSaved={() => setRefresh((value) => value + 1)} />
    ) : summary.stage === 'suspenso' && (
      <div className="warning-banner"><strong>Cobrança suspensa.</strong> Fale com o supervisor antes de acionar.</div>
    )}

    {record.creditor?.payment_instructions && <div className="warning-banner">
      <strong>Instruções de pagamento:</strong> {record.creditor.payment_instructions}{' '}
      <button className="secondary-button" onClick={() => void navigator.clipboard
        .writeText(record.creditor!.payment_instructions)
        .then(() => setMessage('Instruções copiadas.'))
        .catch(() => setError('Não foi possível copiar.'))}>Copiar</button>
    </div>}

    <nav className="customer-record-tabs" aria-label="Seções da ficha">
      {tabs.map((item) => <button key={item.key} className={tab === item.key ? 'active' : ''}
        aria-current={tab === item.key ? 'page' : undefined} onClick={() => setTab(item.key)}>
        <item.icon size={18} /> {item.label}
      </button>)}
    </nav>

    {manage && <AttendancePanel key={customer.id} customerId={customer.id} customerName={String(customer.name)}
      origin={origin} phones={phones.map((item) => item.value)} titles={receivables.filter((title) => Number(title.balance) > 0)} onSaved={(saved) => { setMessage(saved); setRefresh((value) => value + 1) }} />}

    {tab !== 'documents' && <div className={`customer-record-grid ${tab === 'overview' ? '' : 'single'}`}>
      <div className="customer-record-column">
        {show('registration') && <>
          <Panel title="Dados Cadastrais" icon={UserRound} action={user?.role !== 'operator' && <Link to={`/app/clientes/${id}/editar`}><Pencil size={15} /> Editar</Link>}>
            <div className="customer-record-fields">
              <div><span>Nome completo</span><strong>{text(customer.name)}</strong></div>
              <div><span>CPF / CNPJ</span><strong>{document(customer.document)}</strong></div>
              <div><span>Tipo</span><strong>{customer.kind === 'company' ? 'Pessoa jurídica' : 'Pessoa física'}</strong></div>
              <div><span>Status</span><strong>{statusLabel[String(customer.status)] || text(customer.status)}</strong></div>
              <div><span>Carteira / produto</span><strong>{record.portfolio?.name || '—'}</strong></div>
              <div><span>Cadastro</span><strong>{date(customer.created_at)}</strong></div>
            </div>
            {Boolean(customer.notes) && <p className="customer-record-note">{text(customer.notes)}</p>}
          </Panel>
          <Panel title="Contatos" icon={Phone}>
            <ContactList key={id} customerId={id} contacts={contacts} canManage={manage} canUnblock={user?.role !== 'operator'}
              onSaved={() => setRefresh((value) => value + 1)} />
          </Panel>
          <Panel title="Referências" icon={UserRound}>
            <ReferenceList key={id} customerId={id} references={(customer.references || []) as Reference[]} canManage={manage}
              onSaved={() => setRefresh((value) => value + 1)} />
          </Panel>
          <Panel title="Classificação" icon={Tags} action={manage && <button onClick={() => editingClass ? setEditingClass(false) : startClassification()}><Pencil size={15} /> {editingClass ? 'Cancelar' : 'Editar'}</button>}>
            {editingClass ? <form className="customer-record-contact-form" onSubmit={saveClassification}>
              <label>Estágio<select value={stage} onChange={(event) => setStage(event.target.value)}>
                <option value="">Automático ({stageLabels[summary.stage] || summary.stage})</option>
                {Object.entries(stageLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label>Qualificação<select value={qualification} onChange={(event) => setQualification(event.target.value)}>
                <option value="">Sem qualificação</option>
                {Object.entries(qualificationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select></label>
              <label>Marcadores<input value={tagInput} list="customer-tag-suggestions" placeholder="Digite e pressione Enter"
                onChange={(event) => setTagInput(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addTag(tagInput) } }} /></label>
              <datalist id="customer-tag-suggestions">{tagSuggestions.map((tag) => <option key={tag} value={tag} />)}</datalist>
              <div className="inline-actions">{tags.map((tag) => <span className="pill" key={tag}>{tag}
                <button type="button" aria-label={`Remover ${tag}`} onClick={() => setTags(tags.filter((item) => item !== tag))}
                  style={{ border: 0, background: 'transparent', color: 'inherit', padding: 0, display: 'inline-flex' }}><X size={13} /></button></span>)}</div>
              <button className="primary-button" disabled={busy}>Salvar classificação</button>
            </form> : <div className="customer-record-fields">
              <div><span>Estágio</span><strong>{stageLabels[summary.stage] || summary.stage}{customer.stage ? '' : ' (automático)'}</strong></div>
              <div><span>Qualificação</span><strong>{qualificationLabels[String(customer.qualification)] || '—'}</strong></div>
              <div><span>Marcadores</span><strong>{Array.isArray(customer.tags) && customer.tags.length ? customer.tags.join(', ') : '—'}</strong></div>
            </div>}
          </Panel>
        </>}
      </div>

      <div className="customer-record-column">
        {show('contracts') && <>
          <Panel title="Contratos e Débitos" icon={FileText} action={tab === 'overview' && <button onClick={() => setTab('contracts')}>Ver todos</button>}>
            {receivables.length ? <div className="customer-record-table-scroll"><table><thead><tr>{selecting && <th>Negociar</th>}<th>Contrato</th><th>Título</th><th>Vencimento</th><th>Em aberto</th><th>Status</th></tr></thead>
              <tbody>{(tab === 'overview' ? receivables.slice(0, 4) : receivables).map((title) => <tr key={title.id}>
                {selecting && <td><input type="checkbox" aria-label={`Selecionar título ${text(title.number)}`}
                  disabled={unavailable?.[title.id] !== ''} checked={chosen.includes(title)}
                  onChange={(event) => setPicked(event.target.checked ? [...picked, title.id] : picked.filter((item) => item !== title.id))} /></td>}
                <td>{text(contracts.find((item) => item.id === title.contract_id)?.number)}</td><td>{text(title.number)}</td>
                <td>{date(title.due_date)}</td><td>{money(title.balance)}</td>
                <td><span className="customer-record-small-status">{statusLabel[String(title.status)] || text(title.status)}</span>{selecting && unavailable?.[title.id] && <small> {unavailable[title.id]}</small>}</td>
              </tr>)}</tbody></table></div> : <p className="customer-record-empty">Nenhum débito cadastrado.</p>}
            {selecting && <div className="inline-actions">
              <span>{chosen.length} título(s) · {money(chosen.reduce((sum, title) => sum + Number(title.balance), 0))}</span>
              <button type="button" className="primary-button" ref={simulateButton} disabled={!chosen.length}
                onClick={() => simulateSelection(chosen.map((title) => title.id))}>Simular negociação</button>
            </div>}
            {tab === 'contracts' && !manage && <p className="customer-record-note">A negociação fica disponível para a equipe responsável pela carteira.</p>}
            {tab === 'contracts' && contracts.length > 0 && <p className="customer-record-note">{contracts.length} contrato(s) cadastrado(s) para este cliente.</p>}
          </Panel>
          <Panel title="Resumo Financeiro" icon={Coins}>
            <div className="customer-record-financial"><div><span>Total registrado</span><strong>{money(summary.total)}</strong></div><div><span>Pago</span><strong className="paid">{money(summary.paid)}</strong></div><div><span>Em aberto</span><strong className="open">{money(summary.balance)}</strong></div></div>
          </Panel>
          <Panel title="Últimos Pagamentos" icon={CreditCard} action={tab === 'overview' && <button onClick={() => setTab('contracts')}>Ver todos</button>}>
            {payments.length ? <div className="customer-record-table-scroll"><table><thead><tr><th>Data</th><th>Valor</th><th>Forma</th><th>Status</th></tr></thead><tbody>
              {(tab === 'overview' ? payments.slice(0, 3) : payments).map((payment) => <tr key={payment.id}><td>{date(payment.confirmed_at || payment.created_at)}</td><td>{money(payment.amount)}</td><td>{text(payment.method)} · {payment.origin === 'pix_simulado' ? 'Pix simulado' : 'lançamento interno'}</td><td>{statusLabel[String(payment.status)] || text(payment.status)}</td></tr>)}
            </tbody></table></div> : <p className="customer-record-empty">Nenhum pagamento registrado.</p>}
          </Panel>
        </>}
        {tab === 'agreements' && <Panel title="Acordos" icon={Handshake}>
          {agreements.length ? <div className="customer-record-table-scroll"><table><thead><tr><th>Número</th><th>Total</th><th>Pago</th><th>Em aberto</th><th>Status</th></tr></thead><tbody>
            {agreements.map((agreement) => <tr key={agreement.id}><td>{text(agreement.number)}</td><td>{money(agreement.total)}</td><td>{money(agreement.paid)}</td><td>{money(agreement.balance)}</td><td>{statusLabel[String(agreement.status)] || text(agreement.status)}</td></tr>)}
          </tbody></table></div> : <p className="customer-record-empty">Nenhum acordo registrado.</p>}
        </Panel>}
        {tab === 'agreements' && <Panel title="Instrumentos de cobrança (Pix simulado)" icon={CreditCard}>
          <InstrumentList items={record.payment_instruments || []} />
        </Panel>}
      </div>

      <div className="customer-record-column">
        {show('overview') && <Panel title="Agente de IA — Cobrança" icon={Bot} className="customer-record-ai" action={<span className="customer-record-demo">Demonstração</span>}>
          <p id="agente-cliente">Consulte os agentes demonstrativos para analisar o caso, simular abordagens e preparar mensagens.</p>
          {manage ? <div className="customer-record-ai-links">
            <Link to={`/app/ia/analise?customer_id=${id}`}>Resumo do cliente</Link>
            <Link to={`/app/ia/negociacao?customer_id=${id}`}>Sugerir negociação</Link>
            <Link to={`/app/ia/comunicacao?customer_id=${id}`}>Gerar abordagem</Link>
          </div> : <p className="customer-record-note">A execução dos agentes fica disponível para a equipe responsável pela carteira.</p>}
        </Panel>}
        {tab === 'messages' && <Panel title="Mensagens por e-mail" icon={Mail}>
          <MessagesPanel customerId={id} contacts={contacts} contracts={contracts} messages={messages || []}
            canManage={manage} supervisor={user?.role !== 'operator'} onChange={() => setRefresh((value) => value + 1)} />
        </Panel>}
        {show('occurrences') && <Panel title="Linha do tempo" icon={ClipboardList}
          action={occurrences.length > 0 && <button onClick={() => downloadCsv('ocorrencias-cliente.csv', occurrences)}><Download size={15} /> Exportar</button>}>
          <Timeline occurrences={occurrences} agreements={agreements} payments={payments} messages={messages} canManage={manage}
            limit={tab === 'overview' ? 4 : undefined} onChange={() => setRefresh((value) => value + 1)} />
          {manage && <Link className="customer-record-new" to={`/app/cobrancas/ocorrencias/novo?customer_id=${id}`}><Plus size={18} /> Nova Ocorrência</Link>}
        </Panel>}
      </div>
    </div>}

    {tab === 'documents' && <Panel title="Documentos" icon={Paperclip} className="customer-record-documents">
      <p className="customer-record-empty">Ainda não há documentos cadastrados para este cliente.</p>
    </Panel>}
    {tab === 'agreements' && manage && <Link className="customer-record-new customer-record-agreement-link" to={`/app/negociacoes/nova?customer_id=${id}`}><Plus size={18} /> Nova negociação</Link>}
    {tab === 'contracts' && <div className="customer-record-return"><CalendarDays size={16} /> Próximo vencimento em aberto: {date(summary.due_date)}</div>}
  </div>
}
