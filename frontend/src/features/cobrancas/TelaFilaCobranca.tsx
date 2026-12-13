import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarClock, PhoneCall, Play, Sparkles } from 'lucide-react'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { EmptyState, ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { get, post, type Paged, type RecordItem } from '../../servicos/api'
import { useAuth } from '../../app/ContextoAutenticacao'
import { outOfQueue, qualificationLabels } from '../cadastros/classificacao'

const RESULTS = [
  { code: 'contato_cliente', label: 'Falou com o cliente', contact: true },
  { code: 'promessa', label: 'Promessa de pagamento', contact: true },
  { code: 'retorno', label: 'Pediu retorno', contact: true },
  { code: 'recado', label: 'Recado com terceiro', contact: true },
  { code: 'contestacao', label: 'Contestou a dívida', contact: true },
  { code: 'nao_atendeu', label: 'Não atende', contact: false },
  { code: 'ocupado', label: 'Ocupado', contact: false },
  { code: 'caixa_postal', label: 'Caixa postal', contact: false },
  { code: 'desligado', label: 'Desligado / fora de área', contact: false },
  { code: 'telefone_incorreto', label: 'Número incorreto', contact: false },
]

// códigos gravados fora da fila (seed e cadastro genérico)
const OTHER_LABELS: Record<string, string> = {
  ligacao: 'Ligação',
  com_contato: 'Com contato',
  sem_contato: 'Sem contato',
}

export const resultLabel = (code: unknown) =>
  RESULTS.find((r) => r.code === code)?.label ??
  OTHER_LABELS[String(code)] ??
  String(code).replaceAll('_', ' ')

const money = (value: unknown) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value))

const scheduledFor = (o: RecordItem) => String(o.callback_at || o.promise_date)

export const formatDuration = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

export function QueuePage() {
  const { user } = useAuth()
  const [customers, setCustomers] = useState<RecordItem[]>([])
  const [titles, setTitles] = useState<RecordItem[]>([])
  const [occurrences, setOccurrences] = useState<RecordItem[]>([])
  const [index, setIndex] = useState(0)
  const [description, setDescription] = useState('')
  const [type, setType] = useState('contato_cliente')
  const [promiseDate, setPromiseDate] = useState('')
  const [promiseAmount, setPromiseAmount] = useState('')
  const [callbackAt, setCallbackAt] = useState('')
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [clock, setClock] = useState(Date.now())
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const load = () => {
    setLoading(true)
    Promise.all(
      ['customers', 'receivables', 'occurrences'].map((resource) =>
        get<Paged<RecordItem>>(`/${resource}?size=100`),
      ),
    )
      .then(([c, t, o]) => {
        setCustomers(c.items)
        setTitles(t.items)
        setOccurrences(o.items)
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }
  useEffect(load, [])
  useEffect(() => {
    if (!startedAt) return
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [startedAt])
  const queue = useMemo(
    () =>
      customers
        .filter(
          (customer) =>
            user?.role !== 'operator' || !customer.operator_id || customer.operator_id === user.id,
        )
        .filter((customer) => !outOfQueue(customer))
        .map((customer): RecordItem & { titles: RecordItem[] } => ({
          ...customer,
          titles: titles.filter(
            (title) => title.customer_id === customer.id && Number(title.balance) > 0,
          ),
        }))
        .filter((customer) => customer.titles.length)
        .sort(
          (a, b) =>
            Math.max(
              ...b.titles.map((t) =>
                Math.max(0, Date.now() - new Date(String(t.due_date)).getTime()),
              ),
            ) -
            Math.max(
              ...a.titles.map((t) =>
                Math.max(0, Date.now() - new Date(String(t.due_date)).getTime()),
              ),
            ),
        ),
    [customers, titles, user],
  )
  // shortcut: agenda usa só as 100 ocorrências mais recentes carregadas; trocar por rota própria quando a base crescer.
  const agenda = useMemo(
    () =>
      occurrences
        .filter((o) => o.operator_id === user?.id && (o.callback_at || o.promise_date))
        // pendente = ainda é o último contato do cliente
        .filter(
          (o) =>
            !occurrences.some(
              (n) => n.customer_id === o.customer_id && String(n.at) > String(o.at),
            ),
        )
        .sort((a, b) => scheduledFor(a).localeCompare(scheduledFor(b))),
    [occurrences, user],
  )
  const today = new Date().toLocaleDateString('sv-SE')
  const active = queue[index]
  const history = occurrences.filter((item) => item.customer_id === active?.id)
  const elapsed = startedAt ? Math.floor((clock - startedAt) / 1000) : 0
  const goTo = (idx: number) => {
    setIndex(idx)
    setStartedAt(null)
    setDescription('')
    setType('contato_cliente')
    setPromiseDate('')
    setPromiseAmount('')
    setCallbackAt('')
    setMessage('')
  }
  const start = () => {
    setStartedAt(Date.now())
    setClock(Date.now())
    setError('')
    setMessage('')
  }
  const finish = async () => {
    if (!active || !startedAt) return
    const result = RESULTS.find((r) => r.code === type) ?? RESULTS[0]
    const seconds = Math.floor((Date.now() - startedAt) / 1000)
    if (result.code === 'promessa' && (!promiseDate || !(Number(promiseAmount) > 0))) {
      setError('Informe a data e o valor da promessa.')
      return
    }
    if (result.code === 'retorno' && !callbackAt) {
      setError('Informe a data e a hora do retorno.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await post('/occurrences', {
        data: {
          customer_id: active.id,
          type: result.code,
          channel: 'telefone',
          description: description.trim() || result.label,
          result: result.contact ? 'com_contato' : 'sem_contato',
          duration_seconds: seconds,
          ...(result.code === 'promessa' && {
            promise_date: promiseDate,
            promise_amount: promiseAmount,
          }),
          ...(result.code === 'retorno' && { callback_at: callbackAt }),
        },
      })
      goTo((index + 1) % queue.length)
      setMessage(`Acionamento de ${String(active.name)} registrado (${formatDuration(seconds)}).`)
      load()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <PageHeader
        eyebrow="OPERAÇÃO / COBRANÇA"
        title="Fila de cobrança"
        description="Inicie o atendimento, registre o resultado e siga para o próximo cliente."
        actions={
          <button className="secondary-button" onClick={load}>
            Atualizar fila
          </button>
        }
      />
      {error && <ErrorState message={error} />}{' '}
      {message && <div className="success-banner">{message}</div>}
      {loading ? (
        <LoadingState />
      ) : !active ? (
        <EmptyState message="Nenhum cliente com título em aberto." />
      ) : (
        <>
          {agenda.length > 0 && (
            <section className="panel" style={{ marginBottom: 18 }}>
              <div className="panel-heading">
                <h2>
                  <CalendarClock size={19} /> Meus agendamentos
                </h2>
                <span>{agenda.length}</span>
              </div>
              {agenda.slice(0, 8).map((item) => {
                const day = scheduledFor(item).slice(0, 10)
                const late = day < today
                const customer = customers.find((c) => c.id === item.customer_id)
                const position = queue.findIndex((c) => c.id === item.customer_id)
                return (
                  <button
                    key={item.id}
                    className="queue-item"
                    onClick={() => position >= 0 && goTo(position)}
                    disabled={position < 0}
                  >
                    <span
                      className="pill"
                      style={{
                        minWidth: 90,
                        justifyContent: 'center',
                        ...(late && { background: 'var(--bad-bg)', color: 'var(--bad-fg)' }),
                        ...(!late &&
                          day === today && { background: 'var(--warn-bg)', color: 'var(--warn-fg)' }),
                      }}
                    >
                      {late
                        ? 'Atrasado'
                        : day === today
                          ? 'Hoje'
                          : new Date(`${day}T00:00`).toLocaleDateString('pt-BR')}
                    </span>
                    <span>
                      <strong>{String(customer?.name ?? 'Cliente')}</strong>
                      <small>
                        {item.promise_date
                          ? `Promessa de ${money(item.promise_amount)}`
                          : `Retorno às ${scheduledFor(item).slice(11, 16)}`}
                      </small>
                    </span>
                    <ArrowRight size={16} />
                  </button>
                )
              })}
            </section>
          )}
          <div className="queue-layout">
            <section className="panel queue-list">
              <div className="panel-heading">
                <h2>Próximos atendimentos</h2>
                <span>{queue.length}</span>
              </div>
              {queue.slice(0, 25).map((customer, idx) => (
                <button
                  key={customer.id}
                  className={idx === index ? 'queue-item active' : 'queue-item'}
                  onClick={() => goTo(idx)}
                >
                  <span className="avatar">{String(customer.name).slice(0, 1)}</span>
                  <span>
                    <strong>{String(customer.name)}</strong>
                    <small>{customer.titles.length} título(s)</small>
                  </span>
                  <ArrowRight size={16} />
                </button>
              ))}
            </section>
            <section className="queue-main">
              <div className="panel customer-summary">
                <div className="eyebrow">ATENDIMENTO ATUAL</div>
                <h2>{String(active.name)}</h2>
                <p>
                  {String(active.phone || 'Telefone não informado')} ·{' '}
                  {String(active.email || 'E-mail não informado')}
                </p>
                {(Boolean(active.qualification) ||
                  (Array.isArray(active.tags) && active.tags.length > 0)) && (
                  <div className="inline-actions" style={{ marginTop: 10 }}>
                    {Boolean(active.qualification) && (
                      <span className="pill">
                        {qualificationLabels[String(active.qualification)] ??
                          String(active.qualification)}
                      </span>
                    )}
                    {(Array.isArray(active.tags) ? active.tags : []).map((tag) => (
                      <span className="pill" key={String(tag)}>
                        {String(tag)}
                      </span>
                    ))}
                  </div>
                )}
                <div className="summary-metrics">
                  <div>
                    <span>Saldo em aberto</span>
                    <strong>
                      {new Intl.NumberFormat('pt-BR', {
                        style: 'currency',
                        currency: 'BRL',
                      }).format(active.titles.reduce((sum, t) => sum + Number(t.balance), 0))}
                    </strong>
                  </div>
                  <div>
                    <span>Títulos</span>
                    <strong>{active.titles.length}</strong>
                  </div>
                  <div>
                    <span>Histórico</span>
                    <strong>{history.length} contatos</strong>
                  </div>
                </div>
                <div className="inline-actions">
                  <Link className="secondary-button" to={`/app/clientes/${active.id}`}>
                    Ver cliente
                  </Link>
                  <Link
                    className="secondary-button"
                    to={`/app/ia/analise?customer_id=${active.id}`}
                  >
                    <Sparkles size={16} /> Analisar
                  </Link>
                  <Link
                    className="primary-button"
                    to={`/app/negociacoes/nova?customer_id=${active.id}`}
                  >
                    Negociar
                  </Link>
                </div>
              </div>
              <div className="panel">
                <div className="panel-heading">
                  <h2>
                    <PhoneCall size={19} /> Acionamento
                  </h2>
                  {startedAt && <span>Em atendimento · {formatDuration(elapsed)}</span>}
                </div>
                {!startedAt ? (
                  <div className="form-actions">
                    <button
                      className="secondary-button"
                      onClick={() => goTo((index + 1) % queue.length)}
                    >
                      Pular cliente
                    </button>
                    <button className="primary-button" onClick={start}>
                      <Play size={16} /> Iniciar atendimento
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="form-grid">
                      <label>
                        Resultado
                        <select value={type} onChange={(e) => setType(e.target.value)}>
                          <optgroup label="Com contato">
                            {RESULTS.filter((r) => r.contact).map((r) => (
                              <option key={r.code} value={r.code}>
                                {r.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Sem contato">
                            {RESULTS.filter((r) => !r.contact).map((r) => (
                              <option key={r.code} value={r.code}>
                                {r.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </label>
                      {type === 'promessa' && (
                        <>
                          <label>
                            Data da promessa
                            <input
                              type="date"
                              min={today}
                              value={promiseDate}
                              onChange={(e) => setPromiseDate(e.target.value)}
                            />
                          </label>
                          <label>
                            Valor prometido
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={promiseAmount}
                              onChange={(e) => setPromiseAmount(e.target.value)}
                            />
                          </label>
                        </>
                      )}
                      {type === 'retorno' && (
                        <label>
                          Retornar em
                          <input
                            type="datetime-local"
                            value={callbackAt}
                            onChange={(e) => setCallbackAt(e.target.value)}
                          />
                        </label>
                      )}
                      <label className="wide">
                        Descrição (opcional)
                        <textarea
                          rows={3}
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Registre o que aconteceu no atendimento..."
                        />
                      </label>
                    </div>
                    <div className="form-actions">
                      <button
                        className="secondary-button"
                        disabled={busy}
                        onClick={() => goTo(index)}
                      >
                        Cancelar
                      </button>
                      <button
                        className="primary-button"
                        disabled={busy}
                        onClick={() => void finish()}
                      >
                        {busy ? 'Salvando...' : 'Finalizar e próximo'}
                      </button>
                    </div>
                  </>
                )}
              </div>
              <div className="panel">
                <div className="panel-heading">
                  <h2>Histórico recente</h2>
                </div>
                {history.length ? (
                  history.slice(0, 5).map((item) => (
                    <div className="timeline-item" key={item.id}>
                      <span>
                        {new Date(String(item.at)).toLocaleDateString('pt-BR')}
                        {item.duration_seconds != null &&
                          ` · ${formatDuration(Number(item.duration_seconds))}`}
                      </span>
                      <strong>
                        {resultLabel(item.type)}
                        {!!item.promise_date &&
                          ` · ${money(item.promise_amount)} em ${new Date(`${item.promise_date}T00:00`).toLocaleDateString('pt-BR')}`}
                        {!!item.callback_at &&
                          ` · retorno ${new Date(String(item.callback_at)).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`}
                      </strong>
                      <p>{String(item.description)}</p>
                    </div>
                  ))
                ) : (
                  <EmptyState message="Nenhum contato registrado para este cliente." />
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </>
  )
}
