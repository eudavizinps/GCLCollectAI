import type { Simulation } from './TelaFinanceiro'
import { frequencies } from './PropostaAcordo'

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const brl = (value: unknown) => currency.format(Number(value || 0))
const plain = (value: unknown) =>
  Number(value || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR')

export type Limits = {
  max_installments: string
  max_discount_principal: string
  max_discount_fine: string
  max_discount_interest: string
  max_discount_fees: string
  min_installment: string
  min_down_pct: string
  approval_pct: string
  campaigns?: Applied[]
}

export type Applied = { receivable_id: string; name: string; version: number; why: string }

export function CampaignNote({ campaigns, numbers }: { campaigns?: Applied[]; numbers?: Record<string, string> }) {
  if (!campaigns?.length) return null
  return (
    <p role="status" className="limits-note">
      <strong>Campanha aplicada:</strong>{' '}
      {campaigns.map((c) => `${c.name} (v${c.version}) em ${numbers?.[c.receivable_id] ?? 'título'}: ${c.why}`).join('; ')}.
    </p>
  )
}

export function LimitsSummary({ limits, calcDate }: { limits: Limits; calcDate: string }) {
  return (
    <p role="status" className="limits-note">
      <strong>Limites para a seleção</strong> (cálculo em {day(calcDate)}): até{' '}
      {Number(limits.max_installments)} parcelas de no mínimo {brl(limits.min_installment)}, entrada
      mínima de {Number(limits.min_down_pct)}% do total. Desconto: principal{' '}
      {Number(limits.max_discount_principal)}%, multa {Number(limits.max_discount_fine)}%, juros{' '}
      {Number(limits.max_discount_interest)}%, honorários {Number(limits.max_discount_fees)}%. Esses
      tetos do credor não podem ser ultrapassados; desconto total acima de{' '}
      {Number(limits.approval_pct)}% ainda precisa de aprovação.
    </p>
  )
}

export function TitleBreakdown({ simulation }: { simulation: Simulation }) {
  const numbers = Object.fromEntries(simulation.titles.map((t) => [t.receivable_id, t.number]))
  const cells = (row: Simulation['titles'][number]) => [
    ['Saldo', brl(row.balance)],
    ['Multa', brl(row.fine)],
    ['Juros', brl(row.interest)],
    ['Honorários', brl(row.fees)],
    ['Atualizado', brl(row.updated)],
    ['Desconto', brl(row.discount)],
    ['No acordo', brl(row.net)],
  ]
  return (
    <>
      <CampaignNote campaigns={simulation.campaigns} numbers={numbers} />
      <div className="title-scroll">
      <table className="title-table">
        <caption>Valores em R$</caption>
        <thead>
          <tr>
            <th>Título</th>
            <th>Saldo</th>
            <th>Multa</th>
            <th>Juros</th>
            <th>Honor.</th>
            <th>Atualiz.</th>
            <th>Desc.</th>
            <th>No acordo</th>
          </tr>
        </thead>
        <tbody>
          {simulation.titles.map((row) => (
            <tr key={row.receivable_id}>
              <td>
                {row.number}
                <br />
                <small>{row.days_late} dias</small>
              </td>
              {[row.balance, row.fine, row.interest, row.fees, row.updated, row.discount, row.net].map((value, index) => (
                <td key={index}>{plain(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            {[simulation.original, simulation.fine, simulation.interest, simulation.fees, simulation.updated,
              simulation.discount, simulation.total].map((value, index) => (
              <th key={index}>{plain(value)}</th>
            ))}
          </tr>
        </tfoot>
      </table>
      </div>
      <div className="title-cards">
        {simulation.titles.map((row) => (
          <details key={row.receivable_id}>
            <summary>
              {row.number} · {row.days_late} dias · {brl(row.updated)}
            </summary>
            {cells(row).map(([label, value]) => (
              <div className="schedule-row" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </details>
        ))}
      </div>
    </>
  )
}

export type Scenario<P> = { key: string; payload: P; simulation: Simulation }

export function Comparison<P extends { installments: number; frequency: string }>({
  scenarios,
  currentKey,
  busy,
  onUse,
}: {
  scenarios: Scenario<P>[]
  currentKey: string
  busy: boolean
  onUse: (payload: P) => void
}) {
  if (!scenarios.length) return null
  return (
    <>
      <h3>Comparação</h3>
      <div className="scenario-grid">
        {scenarios.map(({ key, payload, simulation }, index) => {
          const cash = payload.installments === 1 && !Number(simulation.down_payment)
          const stale = key !== currentKey
          return (
            <section key={index} aria-label={`Cenário ${index + 1}`}>
              <strong>{cash ? 'À vista' : `${payload.installments}x ${frequencies[payload.frequency as keyof typeof frequencies]}`}</strong>
              <span>Total {brl(simulation.total)}</span>
              <span>Desconto {brl(simulation.discount)}</span>
              <span>Entrada {brl(simulation.down_payment)}</span>
              <span>1º vencimento {day(simulation.schedule[0].due_date)}</span>
              {simulation.requires_approval && <span>Requer aprovação</span>}
              {stale && <span role="status">Desatualizado: a seleção, a data ou a regra mudou</span>}
              <button type="button" className="secondary-button" disabled={busy || stale} onClick={() => onUse(payload)}>
                Usar esta condição
              </button>
            </section>
          )
        })}
      </div>
    </>
  )
}
