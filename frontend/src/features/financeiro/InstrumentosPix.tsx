import { useCallback, useEffect, useState } from 'react'
import { get, post, type Paged, type RecordItem } from '../../servicos/api'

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
  status: 'pending' | 'expired' | 'cancelled'
  external_ref: string
  copy_paste: string
  origin: string
  updated_at: string
}

export const instrumentStatus: Record<string, string> = {
  pending: 'Aguardando pagamento', expired: 'Expirado', cancelled: 'Cancelado',
}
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
              <td>{instrumentStatus[i.status]}</td>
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

export function AgreementPix({ agreement }: { agreement: RecordItem }) {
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
        O Pix fica vinculado à parcela e <strong>não altera saldo nem pagamentos</strong>. A conciliação
        do recebimento ainda não existe: um pagamento só entra pelo lançamento interno.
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
      <InstrumentList items={items}
        onCancel={(item) => void act(() => post(`/payment-instruments/${item.id}/cancel`), 'Pix cancelado.')} />
    </div>
  )
}

export function PixQuery() {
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
      <p>Consulta por cliente, contrato ou situação. Pagamentos desta página são lançamentos internos.</p>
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
    </details>
  )
}
