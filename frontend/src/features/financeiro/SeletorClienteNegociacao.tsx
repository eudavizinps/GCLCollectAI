import { useEffect, useState } from 'react'
import { get, type Paged } from '../../servicos/api'

type Customer = { id: string; name: string; document: string; can_manage: boolean }

export function NegotiationCustomerPicker({ onChoose }: { onChoose: (id: string) => void }) {
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<Paged<Customer> | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setResult(null)
    setError('')
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({ q: query.trim(), sort: 'name', page: String(page), size: '10' })
      get<Paged<Customer>>(`/customers/search?${params}`)
        .then((data) => { if (active) setResult(data) })
        .catch((err) => { if (active) setError(err.message) })
    }, 200)
    return () => { active = false; window.clearTimeout(timer) }
  }, [query, page])
  return (
    <section aria-label="Selecionar cliente">
      <label>Buscar cliente por nome ou documento
        <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1) }} />
      </label>
      {error && <p role="alert">{error}</p>}
      {!result && !error && <p role="status">Buscando clientes…</p>}
      {result && <>
        {result.items.length === 0 && <p>Nenhum cliente encontrado.</p>}
        {result.items.map((c) => (
          <button key={c.id} type="button" className="queue-item" disabled={!c.can_manage}
            onClick={() => onChoose(c.id)}>
            {c.name} · {c.document}{!c.can_manage && ' · Somente consulta'}
          </button>
        ))}
        {result.total > result.size && <div className="inline-actions">
          <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Anterior</button>
          <span>Página {page} de {Math.ceil(result.total / result.size)}</span>
          <button type="button" disabled={page * result.size >= result.total} onClick={() => setPage(page + 1)}>Próxima</button>
        </div>}
      </>}
    </section>
  )
}
