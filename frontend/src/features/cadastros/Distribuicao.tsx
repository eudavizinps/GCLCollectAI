import { useState } from 'react'
import { post } from '../../servicos/api'

type Portfolio = { id: string; name: string; team_id?: string }
type Operator = { id: string; name: string; team_id?: string }
type Preview = {
  customers: number
  applied: boolean
  operators: {
    id: string
    name: string
    before_count: number
    before_amount: string
    after_count: number
    after_amount: string
  }[]
}

const brl = (value: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value)
const summary = (count: number, amount: string) =>
  `${count} · ${brl(Number(amount))} · média ${brl(count ? Number(amount) / count : 0)}`

type Props = { portfolios: Portfolio[]; operators: Operator[]; onApplied: () => void }

export function Distribution({ portfolios, operators, onApplied }: Props) {
  const [portfolioId, setPortfolioId] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [onlyUnassigned, setOnlyUnassigned] = useState(false)
  const [prioritize, setPrioritize] = useState(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const team = portfolios.find((p) => p.id === portfolioId)?.team_id
  const available = operators.filter((o) => team && o.team_id === team)

  // qualquer mudança invalida a prévia: só se aplica o que foi visto
  const edit = (change: () => void) => {
    change()
    setPreview(null)
    setError('')
  }

  const send = async (apply: boolean) => {
    if (apply && !window.confirm(`Distribuir ${preview?.customers} cliente(s)?`)) return
    setBusy(true)
    setError('')
    try {
      const result = await post<Preview>('/customers/distribute', {
        portfolio_id: portfolioId,
        operator_ids: chosen,
        only_unassigned: onlyUnassigned,
        prioritize,
        apply,
      })
      setPreview(result)
      if (apply) onApplied()
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="customer-search-panel">
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Distribuir carteira</summary>
      <div className="form-grid" style={{ marginTop: 14 }}>
        <label>
          Carteira
          <select
            value={portfolioId}
            onChange={(e) =>
              edit(() => {
                setPortfolioId(e.target.value)
                setChosen([])
              })
            }
          >
            <option value="">Selecione...</option>
            {portfolios.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="selection-list">
          <legend>Operadores da equipe</legend>
          {available.map((o) => (
            <label key={o.id}>
              <input
                type="checkbox"
                checked={chosen.includes(o.id)}
                onChange={(e) =>
                  edit(() =>
                    setChosen(
                      e.target.checked ? [...chosen, o.id] : chosen.filter((id) => id !== o.id),
                    ),
                  )
                }
              />
              <span>{o.name}</span>
            </label>
          ))}
          {portfolioId && !available.length && <p>Nenhum operador na equipe desta carteira.</p>}
        </fieldset>
        <label style={{ flexDirection: 'row', alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={onlyUnassigned}
            onChange={(e) => edit(() => setOnlyUnassigned(e.target.checked))}
          />
          Só clientes sem operador
        </label>
        <label style={{ flexDirection: 'row', alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={prioritize}
            onChange={(e) => edit(() => setPrioritize(e.target.checked))}
          />
          Priorizar na fila
        </label>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {preview && (
        <>
          <p role="status">
            {preview.applied ? 'Distribuídos' : 'A distribuir'}: {preview.customers} cliente(s) com
            saldo em aberto.
          </p>
          {preview.operators.map((o) => (
            <div className="schedule-row" key={o.id}>
              <span>{o.name}</span>
              <strong>
                antes {summary(o.before_count, o.before_amount)} → depois{' '}
                {summary(o.after_count, o.after_amount)}
              </strong>
            </div>
          ))}
        </>
      )}
      <div className="form-actions">
        <button
          type="button"
          className="secondary-button"
          disabled={busy || !chosen.length}
          onClick={() => void send(false)}
        >
          Ver antes e depois
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={busy || !preview || preview.applied || !preview.customers}
          onClick={() => void send(true)}
        >
          Distribuir
        </button>
      </div>
    </details>
  )
}
