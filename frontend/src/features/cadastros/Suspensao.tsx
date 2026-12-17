import { useState, type FormEvent } from 'react'
import { post } from '../../servicos/api'

export type SuspensionData = {
  reason: string
  until: string
  note: string
  at: string
  by: string
}

const reasons: Record<string, string> = {
  acao_judicial: 'Ação judicial em andamento',
  nao_localizado: 'Cliente não localizado',
  juridico: 'Contrato no jurídico',
  em_pesquisa: 'Em pesquisa',
  entrega_amigavel: 'Entrega amigável',
  sem_interesse: 'Sem interesse',
  solicitado_credor: 'Solicitado pelo credor',
  suspeita_fraude: 'Suspeita de fraude',
  outro: 'Outro',
}

type Props = {
  customerId: string
  suspension?: SuspensionData
  suspended: boolean
  onSaved: () => void
}

export function Suspension({ customerId, suspension, suspended, onSaved }: Props) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ reason: 'solicitado_credor', until: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const today = new Date().toLocaleDateString('sv-SE')
  const active = suspended && suspension && (!suspension.until || suspension.until >= today)

  const send = async (path: string, body: unknown = {}) => {
    setBusy(true)
    setError('')
    try {
      await post(`/customers/${customerId}/${path}`, body)
      setOpen(false)
      onSaved()
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    void send('suspend', { ...form, until: form.until || null })
  }

  return (
    <div className={suspended ? 'warning-banner' : undefined} style={{ marginBottom: 14 }}>
      {active && (
        <p>
          <strong>Suspenso:</strong> {reasons[suspension.reason] || suspension.reason}
          {suspension.until
            ? ` até ${new Date(`${suspension.until}T00:00`).toLocaleDateString('pt-BR')}`
            : ' sem prazo'}
          {suspension.note && ` · ${suspension.note}`} · {suspension.by}
        </p>
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      <div className="inline-actions">
        {suspended ? (
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => void send('reactivate')}
          >
            Reativar cobrança
          </button>
        ) : (
          <button className="secondary-button" onClick={() => setOpen(!open)}>
            Suspender cobrança
          </button>
        )}
      </div>
      {open && !suspended && (
        <form className="form-grid" onSubmit={submit} style={{ marginTop: 12 }}>
          <label>
            Motivo
            <select
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            >
              {Object.entries(reasons).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Até (vazio = sem prazo)
            <input
              type="date"
              min={today}
              value={form.until}
              onChange={(e) => setForm({ ...form, until: e.target.value })}
            />
          </label>
          <label className="wide">
            Observação
            <input
              maxLength={500}
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </label>
          <div className="form-actions">
            <button className="primary-button" disabled={busy}>
              Confirmar suspensão
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
