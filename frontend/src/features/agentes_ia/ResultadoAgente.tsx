const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
export const brl = (value: unknown) => currency.format(Number(value || 0))
export const day = (value: string) => (value ? new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR') : '—')

export type AgentResult = {
  summary?: string
  answer?: string
  message?: string
  notice?: string
  reference_date?: string
  explanation?: string[]
  recommendations?: string[]
  missing?: string[]
  titles?: { id: string; number: string; due_date: string; balance: string; situation: string; days_late: number; unavailable: string }[]
  proposals?: { total: string; schedule: { number: number; due_date: string; amount: string }[]; titles: { number: string; updated: string }[] }[]
}

export function asText(result: AgentResult, message: string) {
  if (result.message) return message
  return [
    result.summary,
    result.answer,
    ...(result.titles || []).map((t) => `${t.number} · venc. ${day(t.due_date)} · ${brl(t.balance)} · ${t.situation}`),
    ...(result.explanation || []),
    result.missing?.length ? `Dados ausentes: ${result.missing.join(', ')}` : '',
    ...(result.recommendations || []),
  ]
    .filter(Boolean)
    .join('\n')
}

export function AgentResultView({ result, message, onMessage }: {
  result: AgentResult
  message: string
  onMessage: (value: string) => void
}) {
  return (
    <>
      {result.summary && <p><strong>{result.summary}</strong></p>}
      {result.answer && <p><strong>{result.answer}</strong></p>}
      {result.message !== undefined && (
        <label>
          Rascunho (revise antes de usar)
          <textarea rows={8} value={message} onChange={(e) => onMessage(e.target.value)} />
          <small>{result.notice}</small>
        </label>
      )}
      {result.titles?.map((t) => (
        <div className="schedule-row" key={t.id}>
          <span>
            {t.number} · venc. {day(t.due_date)} · {t.situation}
            {t.days_late > 0 && ` · ${t.days_late} dias`}
            {t.unavailable && ` · ${t.unavailable}`}
          </span>
          <strong>{brl(t.balance)}</strong>
        </div>
      ))}
      {result.explanation?.map((line) => <p key={line}>{line}</p>)}
      {result.message === undefined && result.proposals?.map((proposal, index) => (
        <details key={index}>
          <summary>Cenário {index + 1}: títulos e cronograma</summary>
          {proposal.titles.map((t) => (
            <div className="schedule-row" key={t.number}>
              <span>{t.number} (atualizado)</span>
              <strong>{brl(t.updated)}</strong>
            </div>
          ))}
          {proposal.schedule.map((row) => (
            <div className="schedule-row" key={row.number}>
              <span>{row.number === 0 ? 'Entrada' : `Parcela ${row.number}`} · {day(row.due_date)}</span>
              <strong>{brl(row.amount)}</strong>
            </div>
          ))}
        </details>
      ))}
      {Boolean(result.missing?.length) && <div className="warning-banner">Dados ausentes: {result.missing!.join(', ')}</div>}
      {result.recommendations && <ul>{result.recommendations.map((item) => <li key={item}>{item}</li>)}</ul>}
    </>
  )
}
