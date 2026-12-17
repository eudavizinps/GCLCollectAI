import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCheck } from 'lucide-react'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { EmptyState, ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { get, post, type Paged, type RecordItem } from '../../servicos/api'

// a categoria vem do destino do aviso, então vale também para os antigos
const categories = {
  clientes: 'Ocorrências',
  negociacoes: 'Propostas',
  acordos: 'Acordos',
  pagamentos: 'Pagamentos',
  outros: 'Outros',
}

function category(item: RecordItem) {
  const section = String(item.path || '').split('/')[2]
  return section in categories ? (section as keyof typeof categories) : 'outros'
}

export function NotificationsPage() {
  const navigate = useNavigate()
  const [items, setItems] = useState<RecordItem[]>([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [oldestFirst, setOldestFirst] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const load = () => {
    get<Paged<RecordItem>>('/notifications?size=100')
      .then((data) => setItems(data.items))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }
  useEffect(load, [])
  const read = async (item: RecordItem) => {
    try {
      await post(`/notifications/${item.id}/read`)
      navigate(String(item.path || '/app/dashboard'))
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const all = async () => {
    try {
      await post('/notifications/read-all')
      load()
    } catch (err) {
      setError((err as Error).message)
    }
  }
  const term = search.trim().toLocaleLowerCase('pt-BR')
  const visible = items
    .filter(
      (item) =>
        (!filter || category(item) === filter) &&
        String(item.title).toLocaleLowerCase('pt-BR').includes(term),
    )
    .sort((a, b) => String(a.at).localeCompare(String(b.at)) * (oldestFirst ? 1 : -1))
  return (
    <>
      <PageHeader
        eyebrow="VISÃO GERAL / ALERTAS"
        title="Notificações"
        description="Acompanhe aprovações, acordos e pagamentos."
        actions={
          <button className="secondary-button" onClick={() => void all()}>
            <CheckCheck size={17} /> Marcar todas como lidas
          </button>
        }
      />
      {error && <ErrorState message={error} />}{' '}
      {loading ? (
        <LoadingState />
      ) : (
        <div className="panel">
          <div className="inline-actions" style={{ padding: 12 }}>
            <input
              aria-label="Pesquisar notificações"
              placeholder="Pesquisar..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select aria-label="Categoria" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">Todas as categorias</option>
              {Object.entries(categories).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Ordenação"
              value={oldestFirst ? 'old' : 'new'}
              onChange={(e) => setOldestFirst(e.target.value === 'old')}
            >
              <option value="new">Mais recentes</option>
              <option value="old">Mais antigas</option>
            </select>
          </div>
          {visible.length ? (
            visible.map((item) => (
              <button
                key={item.id}
                className={`notification-row ${!item.read ? 'unread' : ''}`}
                onClick={() => void read(item)}
              >
                <span className="notification-dot" />
                <span>
                  <strong>{String(item.title)}</strong>
                  <small>
                    {categories[category(item)]} ·{' '}
                    {new Date(String(item.at)).toLocaleString('pt-BR')}
                  </small>
                </span>
              </button>
            ))
          ) : (
            <EmptyState />
          )}
        </div>
      )}
    </>
  )
}
