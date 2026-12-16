import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import type { RecordItem } from '../../servicos/api'

export const frequencies = {
  semanal: 'Semanal',
  quinzenal: 'Quinzenal',
  mensal: 'Mensal',
  bimestral: 'Bimestral',
  trimestral: 'Trimestral',
  quadrimestral: 'Quadrimestral',
  semestral: 'Semestral',
  anual: 'Anual',
}

type Run = (path: string, body?: unknown) => Promise<void>
type Part = { number: number; due_date: string; amount: string; paid?: string }
type History = {
  status: string
  at: string
  by: string
  note: string
  total?: string
  installments?: number
}
type DueChange = {
  at: string
  by: string
  number: number
  from: string
  to: string
  reason: string
}

const brl = (value: unknown) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0))
const day = (value: string) => new Date(`${value}T00:00`).toLocaleDateString('pt-BR')
const when = (value: string) => new Date(value).toLocaleString('pt-BR')
const partName = (number: number) => (number === 0 ? 'Entrada' : `Parcela ${number}`)

type ProposalProps = {
  detail: RecordItem
  supervisor: boolean
  busy: boolean
  run: Run
  statusName: Record<string, string>
}

export function Proposal({ detail, supervisor, busy, run, statusName }: ProposalProps) {
  const [countering, setCountering] = useState(false)
  const [terms, setTerms] = useState({
    discount_pct: '0',
    down_payment: '0',
    installments: String(detail.installments || 1),
    first_due: '',
    note: '',
  })
  const schedule = (detail.schedule || []) as Part[]
  const history = (detail.history || []) as History[]
  const open = ['draft', 'pending_approval', 'approved', 'counter_offer'].includes(
    String(detail.status),
  )

  const sendCounter = async (event: FormEvent) => {
    event.preventDefault()
    await run(`/negotiations/${detail.id}/counter`, {
      ...terms,
      installments: Number(terms.installments),
    })
    setCountering(false)
  }

  const field = (key: keyof typeof terms, label: string, type: string) => (
    <label>
      {label}
      <input
        type={type}
        step={type === 'number' ? '0.01' : undefined}
        min={type === 'number' ? '0' : undefined}
        required
        value={terms[key]}
        onChange={(e) => setTerms({ ...terms, [key]: e.target.value })}
      />
    </label>
  )

  return (
    <>
      <div className="panel" style={{ marginTop: 18 }}>
        <h2>Proposta</h2>
        <p>
          {brl(detail.total)} · {String(detail.installments)} parcela(s) ·{' '}
          {frequencies[String(detail.frequency) as keyof typeof frequencies] || 'Mensal'} · desconto{' '}
          {brl(detail.discount)}
        </p>
        {schedule.map((row) => (
          <div className="schedule-row" key={row.number}>
            <span>
              {partName(row.number)} · {day(row.due_date)}
            </span>
            <strong>{brl(row.amount)}</strong>
          </div>
        ))}
        <div className="inline-actions no-print">
          <button className="secondary-button" onClick={() => window.print()}>
            Imprimir proposta
          </button>
          {supervisor && detail.status === 'pending_approval' && (
            <button className="secondary-button" onClick={() => setCountering(!countering)}>
              Contraproposta
            </button>
          )}
          {open && (
            <button
              className="danger-button"
              disabled={busy}
              onClick={() => {
                const reason = window.prompt('Motivo do cancelamento')
                if (reason) void run(`/negotiations/${detail.id}/cancel`, { reason })
              }}
            >
              Cancelar proposta
            </button>
          )}
        </div>
        {countering && detail.status === 'pending_approval' && (
          <form className="form-grid no-print" onSubmit={sendCounter}>
            {field('discount_pct', 'Desconto (%)', 'number')}
            {field('down_payment', 'Entrada (R$)', 'number')}
            {field('installments', 'Parcelas', 'number')}
            {field('first_due', 'Primeiro vencimento', 'date')}
            {field('note', 'Motivo', 'text')}
            <div className="form-actions">
              <button className="primary-button" disabled={busy}>
                Enviar contraproposta
              </button>
            </div>
          </form>
        )}
      </div>
      {history.length > 0 && (
        <div className="panel" style={{ marginTop: 18 }}>
          <h2>Histórico</h2>
          {history.map((h, index) => (
            <div className="schedule-row" key={index}>
              <span>
                {when(h.at)} · {statusName[h.status] || h.status}
                {h.by && ` · ${h.by}`}
                {h.note && ` · ${h.note}`}
              </span>
              <strong>
                {brl(h.total)} em {h.installments}x
              </strong>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

type AgreementProps = {
  detail: RecordItem
  supervisor: boolean
  busy: boolean
  run: Run
}

export function AgreementSchedule({ detail, supervisor, busy, run }: AgreementProps) {
  const [form, setForm] = useState({ number: '', due_date: '', reason: '' })
  const schedule = (detail.schedule || []) as Part[]
  const changes = (detail.history || []) as DueChange[]
  const active = detail.status === 'active'
  const unpaid = schedule.filter((p) => Number(p.paid) < Number(p.amount))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    await run(`/agreements/${detail.id}/installments/${form.number}/due`, {
      due_date: form.due_date,
      reason: form.reason,
    })
    setForm({ number: '', due_date: '', reason: '' })
  }

  return (
    <>
      {schedule.map((row) => (
        <div className="schedule-row" key={row.number}>
          <span>
            {partName(row.number)} · {day(row.due_date)}
          </span>
          <strong>
            {brl(row.paid)} / {brl(row.amount)}{' '}
            {active && Number(row.paid) < Number(row.amount) && (
              <Link
                className="text-button no-print"
                to={`/app/pagamentos?agreement_id=${detail.id}&installment=${row.number}`}
              >
                Pagar
              </Link>
            )}
          </strong>
        </div>
      ))}
      {changes.map((c, index) => (
        <p key={index}>
          {when(c.at)} · {c.by} alterou o vencimento da {partName(c.number).toLowerCase()} de{' '}
          {day(c.from)} para {day(c.to)}: {c.reason}
        </p>
      ))}
      {active && supervisor && unpaid.length > 0 && (
        <form className="form-grid no-print" style={{ marginTop: 18 }} onSubmit={submit}>
          <label>
            Alterar vencimento
            <select
              required
              value={form.number}
              onChange={(e) => setForm({ ...form, number: e.target.value })}
            >
              <option value="">Selecione a parcela...</option>
              {unpaid.map((p) => (
                <option key={p.number} value={p.number}>
                  {partName(p.number)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Novo vencimento
            <input
              type="date"
              required
              value={form.due_date}
              onChange={(e) => setForm({ ...form, due_date: e.target.value })}
            />
          </label>
          <label>
            Motivo
            <input
              required
              maxLength={500}
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            />
          </label>
          <div className="form-actions">
            <button className="secondary-button" disabled={busy}>
              Salvar vencimento
            </button>
          </div>
        </form>
      )}
    </>
  )
}
