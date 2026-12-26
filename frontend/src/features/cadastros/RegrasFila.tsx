import { useCallback, useEffect, useState } from 'react'
import { get, patch, post } from '../../servicos/api'

type Counts = { applied: number; already: number; repeated: number; excluded: number; failed: number }
type Rule = {
  id: string
  name: string
  filters: Record<string, string>
  window_start: string
  window_end: string
  responsible_id: string
  responsible_name: string
  version: number
  status: 'active' | 'paused'
  last_run: { at: string; by: string; rule_version: number; counts: Counts } | null
}
type Run = {
  id: string
  at: string
  by: string
  rule_version: number
  counts: Counts
  problems: { customer_id: string; name: string; outcome: string; detail: string }[]
}
type Listing = { rules: Rule[]; responsibles: { id: string; name: string }[] }

const outcomeLabels: Record<string, string> = {
  applied: 'aplicada',
  already: 'já era prioridade',
  repeated: 'repetida no período',
  excluded: 'fora da regra',
  failed: 'falhou',
}
const plural: Record<string, string> = {
  applied: 'aplicadas',
  already: 'já eram prioridade',
  repeated: 'repetidas no período',
  excluded: 'fora da regra',
  failed: 'falharam',
}
const when = (value: string) => new Date(value).toLocaleString('pt-BR')
const summary = (counts: Counts) =>
  Object.entries(counts)
    .filter(([, value]) => value > 0)
    .map(([key, value]) => `${value} ${plural[key]}`)
    .join(' · ') || 'nenhum cliente'

export function SavedRules({ filters }: { filters: Record<string, string> }) {
  const [data, setData] = useState<Listing | null>(null)
  const [name, setName] = useState('')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [responsible, setResponsible] = useState('')
  const [history, setHistory] = useState<{ ruleId: string; runs: Run[] } | null>(null)
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    try {
      setData(await get<Listing>('/queue-rules'))
    } catch (reason) {
      setError((reason as Error).message)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const act = async (id: string, task: () => Promise<string>) => {
    setBusy(id)
    setError('')
    setMessage('')
    try {
      setMessage(await task())
      await load()
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setBusy('')
    }
  }

  const save = () =>
    act('new', async () => {
      await post('/queue-rules', {
        name, filters, window_start: start, window_end: end, responsible_id: responsible,
      })
      setName('')
      return 'Regra salva. Ela só muda a fila quando for executada.'
    })

  const run = (rule: Rule) =>
    act(rule.id, async () => {
      const result = await post<Run>(`/queue-rules/${rule.id}/run`)
      setHistory(null)
      return `Execução da versão ${result.rule_version}: ${summary(result.counts)}.`
    })

  const toggle = (rule: Rule) =>
    act(rule.id, async () => {
      const status = rule.status === 'active' ? 'paused' : 'active'
      await post(`/queue-rules/${rule.id}/status`, { status })
      return status === 'paused' ? 'Regra pausada: nenhuma execução futura será feita.' : 'Regra retomada.'
    })

  const changeResponsible = (rule: Rule, id: string) =>
    act(rule.id, async () => {
      await patch(`/queue-rules/${rule.id}`, { responsible_id: id })
      return 'Responsável alterado: a regra passou para uma nova versão.'
    })

  const showHistory = (rule: Rule) =>
    act(rule.id, async () => {
      if (history?.ruleId === rule.id) setHistory(null)
      else setHistory({ ruleId: rule.id, runs: await get<Run[]>(`/queue-rules/${rule.id}/runs`) })
      return ''
    })

  const hasFilters = Object.keys(filters).length > 0

  return (
    <details className="customer-search-panel">
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Regras de fila salvas</summary>
      <p>
        Cada regra marca como prioridade os clientes da pesquisa que ainda cumprirem as condições no
        momento da execução. A execução é manual, dentro da janela de horário da regra (Brasília).
      </p>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}

      <fieldset className="selection-list">
        <legend>Salvar a pesquisa atual como regra</legend>
        <div className="form-grid">
          <label>
            Nome da regra
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Janela: início
            <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            Janela: fim
            <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <label>
            Responsável
            <select value={responsible} onChange={(e) => setResponsible(e.target.value)}>
              <option value="">Eu</option>
              {data?.responsibles.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
        </div>
        <button
          type="button"
          className="primary-button"
          disabled={!name.trim() || !hasFilters || busy === 'new'}
          onClick={() => void save()}
        >
          Salvar regra
        </button>
        {!hasFilters && <small> Aplique algum filtro na pesquisa para salvar uma regra.</small>}
      </fieldset>

      {data?.rules.length === 0 && <p>Nenhuma regra salva.</p>}
      {data?.rules.map((rule) => (
        <article key={rule.id} className="customer-search-panel" style={{ marginTop: 14 }} aria-label={`Regra ${rule.name}`}>
          <p>
            <strong>{rule.name}</strong> · versão {rule.version} ·{' '}
            {rule.status === 'active' ? 'ativa' : 'pausada'} ·{' '}
            {rule.window_start ? `${rule.window_start} às ${rule.window_end}` : 'qualquer horário'}
          </p>
          <p>
            Responsável: {rule.responsible_name} · Condições:{' '}
            {Object.entries(rule.filters).map(([key, value]) => `${key}=${value}`).join(', ')}
          </p>
          <p>
            {rule.last_run
              ? `Última execução ${when(rule.last_run.at)} (v${rule.last_run.rule_version}, ${rule.last_run.by}): ${summary(rule.last_run.counts)}.`
              : 'Nunca executada.'}
          </p>
          <label>
            Responsável
            <select
              value={rule.responsible_id}
              disabled={busy === rule.id}
              onChange={(e) => void changeResponsible(rule, e.target.value)}
            >
              {data.responsibles.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>{' '}
          <button
            type="button"
            className="primary-button"
            disabled={busy === rule.id || rule.status !== 'active'}
            onClick={() => void run(rule)}
          >
            Executar agora
          </button>{' '}
          <button type="button" className="secondary-button" disabled={busy === rule.id} onClick={() => void toggle(rule)}>
            {rule.status === 'active' ? 'Pausar' : 'Retomar'}
          </button>{' '}
          <button type="button" className="secondary-button" disabled={busy === rule.id} onClick={() => void showHistory(rule)}>
            {history?.ruleId === rule.id ? 'Ocultar histórico' : 'Ver histórico'}
          </button>
          {history?.ruleId === rule.id && (
            <div>
              {history.runs.length === 0 && <p>Sem execuções.</p>}
              {history.runs.map((item) => (
                <div key={item.id}>
                  <p>
                    {when(item.at)} · versão {item.rule_version} · {item.by}: {summary(item.counts)}
                  </p>
                  {item.problems.length > 0 && (
                    <ul>
                      {item.problems.map((problem) => (
                        <li key={`${item.id}-${problem.customer_id}`}>
                          {problem.name}: {outcomeLabels[problem.outcome]}
                          {problem.detail && ` (${problem.detail})`}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </article>
      ))}
    </details>
  )
}
