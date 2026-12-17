import { describePromise, type PromiseDetails } from './promessas'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarClock, Play } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { get } from '../../servicos/api'
import type { QueueItem } from './PainelAtendimento'

type Scheduled = PromiseDetails & {
  id: string
  customer_id: string
  customer: string
  callback_at: string
  promise_date: string
}

const reasonLabels: Record<string, string> = {
  retorno: 'Retorno agendado',
  promessa_quebrada: 'Promessa quebrada',
  prioridade: 'Prioridade',
  acionado_hoje: 'Acionado hoje',
}

export function QueuePage() {
  const navigate = useNavigate()
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [agenda, setAgenda] = useState<Scheduled[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const load = () => {
    setLoading(true)
    setError('')
    get<{ items: QueueItem[]; agenda: Scheduled[] }>('/queue')
      .then((data) => {
        setQueue(data.items)
        setAgenda(data.agenda)
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }
  useEffect(load, [])
  const today = new Date().toLocaleDateString('sv-SE')
  const open = (customerId: string, origin = 'fila') =>
    navigate(`/app/clientes/${customerId}?origem=${origin}`)

  return (
    <>
      <PageHeader
        eyebrow="OPERAÇÃO / COBRANÇA"
        title="Fila de cobrança"
        description="Inicie o atendimento, registre o resultado na ficha e siga para o próximo cliente."
        actions={
          <>
            <button className="secondary-button" onClick={load}>
              Atualizar fila
            </button>
            <button
              className="primary-button"
              disabled={loading || !queue.length}
              onClick={() => open(queue[0].id)}
            >
              <Play size={16} /> Iniciar atendimento
            </button>
          </>
        }
      />
      {error && <ErrorState message={error} />}
      {loading ? (
        <LoadingState />
      ) : (
        <>
          {agenda.length > 0 && (
            <section className="panel" style={{ marginBottom: 18 }}>
              <div className="panel-heading">
                <h2>
                  <CalendarClock size={19} /> Meus agendamentos
                </h2>
                <span>{agenda.length}</span>
              </div>
              {agenda.slice(0, 8).map((item) => {
                const scheduled = item.callback_at || item.promise_date
                const day = scheduled.slice(0, 10)
                const late = item.callback_at ? day < today : item.promise_overdue
                return (
                  <button
                    key={item.id}
                    className="queue-item"
                    onClick={() => open(item.customer_id, 'agendamento')}
                  >
                    <span
                      className="pill"
                      style={{
                        minWidth: 90,
                        justifyContent: 'center',
                        ...(late && { background: 'var(--bad-bg)', color: 'var(--bad-fg)' }),
                        ...(!late &&
                          day === today && { background: 'var(--warn-bg)', color: 'var(--warn-fg)' }),
                      }}
                    >
                      {late
                        ? 'Atrasado'
                        : day === today
                          ? 'Hoje'
                          : new Date(`${day}T00:00`).toLocaleDateString('pt-BR')}
                    </span>
                    <span>
                      <strong>{item.customer}</strong>
                      <small>
                        {item.promise_date
                          ? describePromise(item)
                          : `Retorno às ${scheduled.slice(11, 16)}`}
                      </small>
                    </span>
                    <ArrowRight size={16} />
                  </button>
                )
              })}
            </section>
          )}
          <section className="panel">
            <div className="panel-heading">
              <h2>Próximos atendimentos</h2>
              <span>{queue.length}</span>
            </div>
            {!queue.length && <EmptyState message="Nenhum cliente com título em aberto." />}
            {queue.slice(0, 25).map((customer) => (
              <button key={customer.id} className="queue-item" onClick={() => open(customer.id)}>
                <span className="avatar">{customer.name.slice(0, 1)}</span>
                <span>
                  <strong>{customer.name}</strong>
                  <small>
                    {customer.titles} título(s) · {customer.delay_days} dias de atraso
                  </small>
                </span>
                {customer.reason && <span className="pill">{customer.reason === 'promessa_quebrada' ? describePromise(customer) : reasonLabels[customer.reason]}</span>}
                <ArrowRight size={16} />
              </button>
            ))}
          </section>
        </>
      )}
    </>
  )
}
