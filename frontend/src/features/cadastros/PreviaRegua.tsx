import { useEffect, useState } from 'react'
import { post } from '../../servicos/api'

type Preview = {
  action: string
  criteria: Record<string, string>
  matched: number
  included: number
  already: number
  excluded: { reason: string; count: number }[]
  examples: { id: string; name: string; amount: string; delay_days: number }[]
  notice: string
}

const brl = (value: string) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value))

export function RulePreview({ filters }: { filters: Record<string, string> }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const key = JSON.stringify(filters)
  // outra pesquisa, outra regra: a prévia anterior deixa de valer
  useEffect(() => {
    setPreview(null)
    setError('')
  }, [key])

  const simulate = async () => {
    setBusy(true)
    setError('')
    try {
      setPreview(await post<Preview>('/queue-rules/preview', { filters }))
    } catch (reason) {
      setPreview(null)
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="customer-search-panel">
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Simular regra de fila</summary>
      <p>
        Pergunta: quantos dos clientes desta pesquisa entrariam como prioridade na fila? Nada é
        alterado.
      </p>
      <button type="button" className="primary-button" disabled={busy} onClick={() => void simulate()}>
        {busy ? 'Calculando…' : 'Simular regra'}
      </button>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <div role="status">
          <p>
            <strong>{preview.action}</strong>
          </p>
          <p>
            {preview.matched} cliente(s) na pesquisa · <strong>{preview.included} entrariam</strong> ·{' '}
            {preview.already} já são prioridade
          </p>
          {preview.excluded.length > 0 && (
            <ul>
              {preview.excluded.map((item) => (
                <li key={item.reason}>
                  {item.reason}: {item.count} fora da regra
                </li>
              ))}
            </ul>
          )}
          {preview.examples.length > 0 && (
            <>
              <p>Exemplos:</p>
              <ul>
                {preview.examples.map((item) => (
                  <li key={item.id}>
                    {item.name} · {brl(item.amount)} · {item.delay_days} dias de atraso
                  </li>
                ))}
              </ul>
            </>
          )}
          <small>{preview.notice}</small>
        </div>
      )}
    </details>
  )
}
