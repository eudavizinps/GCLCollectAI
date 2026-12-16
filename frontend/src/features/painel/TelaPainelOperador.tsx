import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BadgeCheck, Clock, HandCoins, PhoneCall, RefreshCw } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { EmptyState, ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { get } from '../../servicos/api'
import { formatDuration, resultLabel } from '../cobrancas/PainelAtendimento'

type OperatorOverview = {
  calls_today: number
  contacts_today: number
  contact_rate: number
  avg_seconds: number
  daily_average: number
  promised_today: string
  promises: { pending: number; kept: number; broken: number }
  agreements_today: number
  agreements_today_total: string
  week: { day: string; calls: number; contacts: number }[]
  recent: {
    id: string
    at: string
    customer_id: string
    customer: string
    type: string
    result?: string
    duration_seconds?: number
  }[]
}

const brl = (value: string) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value))

export function OperatorDashboardPage() {
  const [data, setData] = useState<OperatorOverview | null>(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    setError('')
    get<OperatorOverview>('/dashboard/operator')
      .then(setData)
      .catch((err) => setError(err.message))
  }, [refresh])
  const stats = data && [
    {
      label: 'Acionamentos hoje',
      value: String(data.calls_today),
      hint: `Média de ${data.daily_average.toLocaleString('pt-BR')} por dia nos últimos 7 dias`,
      icon: PhoneCall,
    },
    {
      label: 'Taxa de contato',
      value: `${data.contact_rate.toLocaleString('pt-BR')}%`,
      hint: `${data.contacts_today} com contato hoje`,
      icon: BadgeCheck,
    },
    {
      label: 'Tempo médio',
      value: formatDuration(data.avg_seconds),
      hint: 'Por atendimento hoje',
      icon: Clock,
    },
    {
      label: 'Prometido hoje',
      value: brl(data.promised_today),
      hint: `${data.agreements_today} acordo(s) hoje · ${brl(data.agreements_today_total)}`,
      icon: HandCoins,
    },
  ]
  return (
    <>
      <PageHeader
        eyebrow="VISÃO GERAL / OPERADOR"
        title="Meu desempenho"
        description="Seus acionamentos, promessas e acordos do dia."
        actions={
          <button className="secondary-button" onClick={() => setRefresh((v) => v + 1)}>
            <RefreshCw size={16} /> Atualizar
          </button>
        }
      />
      {error && <ErrorState message={error} retry={() => setRefresh((v) => v + 1)} />}
      {!data || !stats ? (
        !error && <LoadingState />
      ) : (
        <>
          <div className="stats-grid">
            {stats.map((stat, idx) => (
              <div className={`stat-card ${idx === 0 ? 'accent' : ''}`} key={stat.label}>
                <div className="stat-head">
                  <span>{stat.label}</span>
                  <stat.icon size={19} />
                </div>
                <strong>{stat.value}</strong>
                <small>{stat.hint}</small>
              </div>
            ))}
          </div>
          <div className="dashboard-grid">
            <section className="panel chart-panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">ÚLTIMOS 7 DIAS</span>
                  <h2>Acionamentos por dia</h2>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart
                  data={data.week.map((d) => ({
                    ...d,
                    label: new Date(`${d.day}T00:00`).toLocaleDateString('pt-BR', {
                      day: '2-digit',
                      month: '2-digit',
                    }),
                  }))}
                >
                  <CartesianGrid stroke="#e0d4f2" vertical={false} />
                  <XAxis dataKey="label" stroke="#6b5d80" tickLine={false} />
                  <YAxis stroke="#6b5d80" tickLine={false} allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="calls" name="Acionamentos" fill="#c084fc" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="contacts" name="Com contato" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </section>
            <section className="panel portfolio-panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">ÚLTIMOS 30 DIAS</span>
                  <h2>Promessas</h2>
                </div>
              </div>
              <div className="summary-metrics" style={{ flexDirection: 'column', gap: 14 }}>
                <div>
                  <span>Cumpridas</span>
                  <strong style={{ color: 'var(--ok-fg)' }}>{data.promises.kept}</strong>
                </div>
                <div>
                  <span>Pendentes</span>
                  <strong>{data.promises.pending}</strong>
                </div>
                <div>
                  <span>Quebradas</span>
                  <strong style={{ color: 'var(--bad-fg)' }}>{data.promises.broken}</strong>
                </div>
              </div>
              <Link className="secondary-button" to="/app/cobrancas/fila">
                Ir para a fila
              </Link>
            </section>
          </div>
          <section className="panel">
            <div className="panel-heading">
              <h2>Últimos acionamentos</h2>
            </div>
            {data.recent.length ? (
              data.recent.map((item) => (
                <div className="timeline-item" key={item.id}>
                  <span>
                    {new Date(item.at).toLocaleString('pt-BR', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                    {item.duration_seconds != null && ` · ${formatDuration(item.duration_seconds)}`}
                  </span>
                  <strong>
                    <Link to={`/app/clientes/${item.customer_id}`}>{item.customer}</Link> ·{' '}
                    {resultLabel(item.type)}
                  </strong>
                </div>
              ))
            ) : (
              <EmptyState message="Você ainda não registrou acionamentos." />
            )}
          </section>
        </>
      )}
    </>
  )
}
