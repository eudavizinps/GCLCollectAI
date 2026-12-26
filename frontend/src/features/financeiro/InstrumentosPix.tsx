import { useCallback, useEffect, useState } from 'react'
import { get, post, type Paged, type RecordItem } from '../../servicos/api'
import { useAuth } from '../../app/ContextoAutenticacao'

export type Instrument = {
  id: string
  agreement_id: string
  agreement_number?: string
  customer_name?: string
  contracts?: string[]
  installment: number
  amount: string
  due_date: string
  expires_at: string
  status: 'pending' | 'expired' | 'cancelled' | 'paid' | 'refunded'
  paid_amount?: string
  payment_id?: string
  external_ref: string
  copy_paste: string
  origin: string
  updated_at: string
}

export const instrumentStatus: Record<string, string> = {
  pending: 'Aguardando pagamento', expired: 'Expirado', cancelled: 'Cancelado',
  paid: 'Pago e conciliado', refunded: 'Estornado',
}
export type ProviderResult = {
  id: string; status: 'applied' | 'pending_review' | 'rejected'; reason: string; amount: string
  type: 'paid' | 'refunded'; external_ref: string; event_id: string; received_at: string; duplicate?: boolean
  note?: string
}
const eventStatus: Record<string, string> = {
  applied: 'Aplicado', pending_review: 'Pendente de revisão', rejected: 'Rejeitado',
}
const eventType: Record<string, string> = { paid: 'Recebimento', refunded: 'Estorno' }
const brl = (value: unknown) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0))
const day = (value: string) => new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR')
const part = (n: number) => (n === 0 ? 'Entrada' : `Parcela ${n}`)

export function InstrumentList({ items, showCustomer = false, onCancel }: {
  items: Instrument[]
  showCustomer?: boolean
  onCancel?: (item: Instrument) => void
}) {
  if (!items.length) return <p className="customer-record-empty">Nenhum instrumento de cobrança.</p>
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {showCustomer && <th>Cliente</th>}
            <th>Acordo</th>
            <th>Parcela</th>
            <th>Valor</th>
            <th>Vencimento</th>
            <th>Situação</th>
            <th>Referência</th>
            <th>Atualizado</th>
            {onCancel && <th></th>}
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              {showCustomer && <td>{i.customer_name}</td>}
              <td>{i.agreement_number || i.agreement_id.slice(0, 8)}{i.contracts?.length ? ` · ${i.contracts.join(', ')}` : ''}</td>
              <td>{part(i.installment)}</td>
              <td>{brl(i.amount)}</td>
              <td>{day(i.due_date)} (expira {day(i.expires_at)})</td>
              <td>
                {instrumentStatus[i.status]}
                {i.paid_amount && <><br /><small>conciliado: {part(i.installment)}, {brl(i.paid_amount)}</small></>}
              </td>
              <td title={i.copy_paste}>Pix · {i.external_ref} · {i.origin}</td>
              <td>{new Date(i.updated_at).toLocaleString('pt-BR')}</td>
              {onCancel && (
                <td>
                  {i.status === 'pending' && (
                    <button type="button" className="secondary-button" onClick={() => onCancel(i)}>Cancelar</button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function AgreementPix({ agreement, onChanged }: { agreement: RecordItem; onChanged?: () => void }) {
  const { user } = useAuth()
  const supervisor = user?.role !== 'operator'
  const [items, setItems] = useState<Instrument[]>([])
  const [number, setNumber] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const schedule = (agreement.schedule || []) as { number: number; amount: string; paid: string }[]
  const pending = new Set(items.filter((i) => i.status === 'pending').map((i) => i.installment))
  const options = schedule.filter((p) => Number(p.paid) < Number(p.amount) && !pending.has(p.number))
  const load = useCallback(() =>
    get<Paged<Instrument>>(`/payment-instruments?agreement_id=${agreement.id}&size=100`)
      .then((data) => setItems(data.items))
      .catch((reason) => setError(reason.message)), [agreement.id])
  useEffect(() => { void load() }, [load])

  const act = async (task: () => Promise<unknown>, done: string) => {
    setError('')
    setInfo('')
    try {
      await task()
      setInfo(done)
      await load()
    } catch (reason) {
      setError((reason as Error).message)
    }
  }
  return (
    <div className="panel" aria-label="Cobrança por Pix">
      <h2>Cobrança por Pix (simulado)</h2>
      <p>
        Gerar o Pix <strong>não altera saldo nem pagamentos</strong>. O saldo só muda quando o retorno do
        provedor (simulado) é validado, uma única vez e pela parcela do Pix; valor diferente, Pix cancelado
        ou expirado e referência desconhecida ficam pendentes de revisão.
      </p>
      {error && <p role="alert">{error}</p>}
      {info && <p role="status">{info}</p>}
      {agreement.status === 'active' && (
        <div className="inline-actions">
          <select aria-label="Parcela para o Pix" value={number} onChange={(e) => setNumber(e.target.value)}>
            <option value="">Parcela...</option>
            {options.map((p) => (
              <option key={p.number} value={p.number}>
                {part(p.number)} · em aberto {brl(Number(p.amount) - Number(p.paid))}
              </option>
            ))}
          </select>
          <button type="button" className="primary-button" disabled={!number}
            onClick={() => void act(async () => { await post(`/agreements/${agreement.id}/installments/${number}/pix`); setNumber('') }, 'Pix gerado (simulado). Nenhum valor foi cobrado ou recebido.')}>
            Gerar Pix
          </button>
        </div>
      )}
      {supervisor && <ProviderSimulator items={items} onSent={async () => { await load(); onChanged?.() }} />}
      <InstrumentList items={items}
        onCancel={(item) => void act(() => post(`/payment-instruments/${item.id}/cancel`), 'Pix cancelado.')} />
    </div>
  )
}

export function PixQuery() {
  const { user } = useAuth()
  const [filters, setFilters] = useState({ customer: '', contract: '', status: '' })
  const [data, setData] = useState<Paged<Instrument> | null>(null)
  const [page, setPage] = useState(1)
  const [error, setError] = useState('')
  useEffect(() => {
    const params = new URLSearchParams({ ...filters, page: String(page), size: '10' })
    const timer = window.setTimeout(() => {
      get<Paged<Instrument>>(`/payment-instruments?${params}`)
        .then((result) => { setData(result); setError('') })
        .catch((reason) => setError(reason.message))
    }, 250)
    return () => window.clearTimeout(timer)
  }, [filters, page])
  const set = (key: keyof typeof filters, value: string) => { setFilters({ ...filters, [key]: value }); setPage(1) }
  return (
    <details className="panel" aria-label="Instrumentos de cobrança">
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Instrumentos de cobrança (Pix simulado)</summary>
      <p>Consulta por cliente, contrato ou situação. Os pagamentos desta página são lançamentos internos ou Pix conciliados.</p>
      <div className="form-grid">
        <label>Cliente<input value={filters.customer} onChange={(e) => set('customer', e.target.value)} /></label>
        <label>Contrato<input value={filters.contract} onChange={(e) => set('contract', e.target.value)} /></label>
        <label>Situação
          <select value={filters.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">Todas</option>
            {Object.entries(instrumentStatus).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && <InstrumentList items={data.items} showCustomer />}
      {data && data.total > data.size && (
        <div className="inline-actions">
          <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</button>
          <span>Página {page} de {Math.ceil(data.total / data.size)}</span>
          <button type="button" disabled={page * data.size >= data.total} onClick={() => setPage(page + 1)}>Próxima</button>
        </div>
      )}
      {user?.role !== 'operator' && <EventReview />}
    </details>
  )
}

function ProviderSimulator({ items, onSent }: { items: Instrument[]; onSent: () => Promise<unknown> | void }) {
  const usable = items.filter((i) => i.status !== 'refunded')
  const [ref, setRef] = useState('')
  const [type, setType] = useState<'paid' | 'refunded'>('paid')
  const [amount, setAmount] = useState('')
  const [last, setLast] = useState<{ event_id: string; external_ref: string; type: string; amount: string } | null>(null)
  const [result, setResult] = useState<ProviderResult | null>(null)
  const [error, setError] = useState('')
  const chosen = usable.find((i) => i.external_ref === ref)
  const send = async (body: { event_id: string; external_ref: string; type: string; amount: string }) => {
    setError('')
    try {
      setResult(await post<ProviderResult>('/payment-instruments/provider-events', body))
      setLast(body)
      await onSent()
    } catch (reason) {
      setError((reason as Error).message)
    }
  }
  return (
    <fieldset className="selection-list" style={{ maxHeight: 'none', overflow: 'visible' }}>
      <legend>Demonstração: retorno do provedor (simulado)</legend>
      <div className="form-grid">
        <label>Pix
          <select value={ref} onChange={(e) => { setRef(e.target.value); setAmount('') }}>
            <option value="">Selecione...</option>
            {usable.map((i) => <option key={i.id} value={i.external_ref}>{part(i.installment)} · {i.external_ref} · {instrumentStatus[i.status]}</option>)}
          </select>
        </label>
        <label>Tipo
          <select value={type} onChange={(e) => setType(e.target.value as 'paid' | 'refunded')}>
            <option value="paid">Recebimento</option>
            <option value="refunded">Estorno</option>
          </select>
        </label>
        <label>Valor (R$)
          <input inputMode="decimal" value={amount} placeholder={chosen ? String(type === 'refunded' ? chosen.paid_amount ?? chosen.amount : chosen.amount) : ''}
            onChange={(e) => setAmount(e.target.value)} />
        </label>
      </div>
      <div className="inline-actions">
        <button type="button" className="secondary-button" disabled={!chosen}
          onClick={() => chosen && void send({ event_id: crypto.randomUUID(), external_ref: chosen.external_ref, type,
            amount: amount || String(type === 'refunded' ? chosen.paid_amount ?? chosen.amount : chosen.amount) })}>
          Enviar retorno
        </button>
        <button type="button" className="secondary-button" disabled={!last} onClick={() => last && void send(last)}>
          Reenviar o último evento
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          {result.duplicate ? 'Evento repetido: nada foi alterado. ' : ''}
          {eventType[result.type]} de {brl(result.amount)}: {eventStatus[result.status]}
          {result.reason && ` — ${result.reason}`}.
        </p>
      )}
    </fieldset>
  )
}

function EventReview() {
  const [data, setData] = useState<Paged<ProviderResult> | null>(null)
  const [status, setStatus] = useState('pending_review')
  const [error, setError] = useState('')
  const load = useCallback(() =>
    get<Paged<ProviderResult>>(`/instrument-events?status=${status}&size=20`)
      .then(setData).catch((reason) => setError(reason.message)), [status])
  useEffect(() => { void load() }, [load])
  const resolve = async (event: ProviderResult, action: 'accept' | 'reject') => {
    const note = window.prompt(action === 'accept' ? 'Observação (opcional):' : 'Motivo da rejeição:') ?? null
    if (note === null) return
    setError('')
    try {
      await post(`/instrument-events/${event.id}/resolve`, { action, note })
      await load()
    } catch (reason) {
      setError((reason as Error).message)
    }
  }
  return (
    <section aria-label="Eventos do provedor">
      <h3>Eventos do provedor</h3>
      <label>Situação
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          {Object.entries(eventStatus).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {data?.items.length === 0 && <p className="customer-record-empty">Nenhum evento.</p>}
      {data?.items.map((e) => (
        <p key={e.id}>
          {new Date(e.received_at).toLocaleString('pt-BR')} · {eventType[e.type]} de {brl(e.amount)} · {e.external_ref} ·{' '}
          <strong>{eventStatus[e.status]}</strong>{e.reason && ` · ${e.reason}`}{e.note && ` · ${e.note}`}{' '}
          {e.status === 'pending_review' && (
            <>
              <button type="button" className="secondary-button" onClick={() => void resolve(e, 'accept')}>Aceitar</button>{' '}
              <button type="button" className="secondary-button" onClick={() => void resolve(e, 'reject')}>Rejeitar</button>
            </>
          )}
        </p>
      ))}
      <small>Rejeitar não altera saldo. Aceitar registra o recebimento (ou o estorno) pela mesma trilha do pagamento.</small>
    </section>
  )
}
