import { describePromise, promiseLabels, type PromiseDetails } from '../cobrancas/promessas'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { BadgeCheck, Clock, HandCoins, PhoneCall, RefreshCw } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { EmptyState, ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { get } from '../../servicos/api'
import { formatDuration, resultLabel } from '../cobrancas/PainelAtendimento'

type OperatorOverview = {
  calls: number
  contacts: number
  contact_rate: number
  avg_seconds: number
  daily_average: number
  promised: string
  promise_count: number
  promises: Record<string, number>
  matured: number
  kept_on_time: number
  promise_rows: (PromiseDetails & { id: string; customer_id: string; customer: string; due: string })[]
  agreements: number
  agreements_total: string
  agreement_average: string
  agreements_per_day: number
  agreement_series: { label: string; count: number; total: string }[]
  days: { day: string; calls: number; contacts: number }[]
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

type Agenda = PromiseDetails & {
  id: string
  customer_id: string
  customer: string
  callback_at: string
  promise_date: string
}

const periods = {
  hoje: 'Hoje',
  ontem: 'Ontem',
  semana: 'Semana atual',
  mes: 'Mês atual',
  personalizado: 'Personalizado',
}

const iso = (date: Date) => date.toLocaleDateString('sv-SE')
const shortDay = (day: string) =>
  new Date(`${day}T00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

function range(period: string) {
  const end = new Date()
  const start = new Date()
  if (period === 'ontem') {
    start.setDate(start.getDate() - 1)
    end.setDate(end.getDate() - 1)
  }
  if (period === 'semana') start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  if (period === 'mes') start.setDate(1)
  return { start: iso(start), end: iso(end) }
}

export function OperatorDashboardPage() {
  const [data, setData] = useState<OperatorOverview | null>(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [period, setPeriod] = useState('hoje')
  const [custom, setCustom] = useState(() => range('mes'))
  const [agenda, setAgenda] = useState<Agenda[]>([])
  const { start, end } = period === 'personalizado' ? custom : range(period)
  useEffect(() => {
    if (!start || !end) return
    let active = true
    setError('')
    get<OperatorOverview>(`/dashboard/operator?start=${start}&end=${end}`)
      .then((value) => active && setData(value))
      .catch((err) => active && setError(err.message))
    return () => {
      active = false
    }
  }, [start, end, refresh])
  useEffect(() => {
    get<{ agenda: Agenda[] }>('/queue')
      .then((value) => setAgenda(value.agenda))
      .catch((err) => setError(err.message))
  }, [refresh])
  const periodLabel = periods[period as keyof typeof periods].toUpperCase()
  const stats = data && [
    {
      label: 'Acionamentos',
      value: String(data.calls),
      hint: `Média de ${data.daily_average.toLocaleString('pt-BR')} por dia no gráfico`,
      icon: PhoneCall,
    },
    {
      label: 'Taxa de contato',
      value: `${data.contact_rate.toLocaleString('pt-BR')}%`,
      hint: `${data.contacts} com contato`,
      icon: BadgeCheck,
    },
    {
      label: 'Tempo médio',
      value: formatDuration(data.avg_seconds),
      hint: 'Por atendimento',
      icon: Clock,
    },
    {
      label: 'Prometido',
      value: brl(data.promised),
      hint: `${data.promise_count} promessa(s) no período`,
      icon: HandCoins,
    },
  ]
  return (
    <>
      <PageHeader
        eyebrow="VISÃO GERAL / OPERADOR"
        title="Meu desempenho"
        description="Seus acionamentos, promessas, acordos e agendamentos."
        actions={
          <>
            <select aria-label="Período" value={period} onChange={(e) => setPeriod(e.target.value)}>
              {Object.entries(periods).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            {period === 'personalizado' &&
              (['start', 'end'] as const).map((key) => (
                <input
                  key={key}
                  type="date"
                  aria-label={key === 'start' ? 'Data inicial' : 'Data final'}
                  value={custom[key]}
                  onChange={(e) => setCustom({ ...custom, [key]: e.target.value })}
                />
              ))}
            <button className="secondary-button" onClick={() => setRefresh((v) => v + 1)}>
              <RefreshCw size={16} /> Atualizar
            </button>
          </>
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
                  <span className="eyebrow">{periodLabel}</span>
                  <h2>Acionamentos por dia</h2>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={250}>
                <BarChart data={data.days.map((d) => ({ ...d, label: shortDay(d.day) }))}>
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
                {Object.entries(data.promises).map(([status, count]) => (
                  <div key={status}><span>{promiseLabels[status]}</span><strong>{count}</strong></div>
                ))}
              </div>
              <p>Cumprimento no prazo: {data.matured ? `${Math.round(100 * data.kept_on_time / data.matured)}%` : '—'}
                {' '}({data.kept_on_time} de {data.matured} com prazo encerrado e sem revisão pendente).</p>
              <details>
                <summary>Conferir promessas ({data.promise_rows.length})</summary>
                {data.promise_rows.map((row) => <p key={row.id}>
                  <Link to={`/app/clientes/${row.customer_id}`}>{row.customer}</Link>
                  {' · '}{shortDay(row.due)} · {describePromise(row)}
                </p>)}
              </details>
              <Link className="secondary-button" to="/app/cobrancas/fila">
                Ir para a fila
              </Link>
            </section>
          </div>
          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-heading">
              <div>
                <span className="eyebrow">{periodLabel}</span>
                <h2>Acordos</h2>
              </div>
              <span>
                {data.agreements} · {brl(data.agreements_total)} · média{' '}
                {brl(data.agreement_average)} ·{' '}
                {data.agreements_per_day.toLocaleString('pt-BR')} por dia
              </span>
            </div>
            {data.agreements ? (
              <ResponsiveContainer width="100%" height={220}>
                <BarChart
                  data={data.agreement_series.map((s) => ({
                    ...s,
                    label: s.label.endsWith('h') ? s.label : shortDay(s.label),
                  }))}
                >
                  <CartesianGrid stroke="#e0d4f2" vertical={false} />
                  <XAxis dataKey="label" stroke="#6b5d80" tickLine={false} />
                  <YAxis stroke="#6b5d80" tickLine={false} allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" name="Acordos" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <EmptyState message="Nenhum acordo no período." />
            )}
          </section>
          <section className="panel" style={{ marginBottom: 18 }}>
            <div className="panel-heading">
              <h2>Agendamentos</h2>
            </div>
            {agenda.length ? (
              agenda.map((item) => {
                const late = item.callback_at
                  ? new Date(item.callback_at) < new Date()
                  : item.promise_overdue
                return (
                  <div className="timeline-item" key={item.id}>
                    <span>
                      {item.callback_at
                        ? `Retorno · ${new Date(item.callback_at).toLocaleString('pt-BR', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}`
                        : `Promessa · ${shortDay(item.promise_date)}`}
                    </span>
                    <strong>
                      <Link to={`/app/clientes/${item.customer_id}`}>{item.customer}</Link> ·{' '}
                      {item.promise_status ? describePromise(item) : late ? 'Atrasado' : 'Agendado'}
                    </strong>
                  </div>
                )
              })
            ) : (
              <EmptyState message="Nenhum agendamento pendente." />
            )}
          </section>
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
