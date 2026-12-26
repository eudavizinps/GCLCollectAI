import { useState } from 'react'
import { describePromise } from '../cobrancas/promessas'
import { Pin } from 'lucide-react'
import { post, type RecordItem } from '../../servicos/api'
import { useAuth } from '../../app/ContextoAutenticacao'
import { formatDuration, resultLabel } from '../cobrancas/PainelAtendimento'
import { stateLabels, type Message } from './PainelMensagens'

const kinds = {
  acionamento: 'Acionamentos',
  promessa: 'Promessas',
  alegacao: 'Alegações de pagamento',
  acordo: 'Acordos',
  pagamento: 'Pagamentos',
  mensagem: 'Mensagens',
}
type Kind = keyof typeof kinds

const claimLabels: Record<string, string> = {
  a_confirmar: 'A confirmar',
  confirmado: 'Confirmado',
  cancelado: 'Cancelado',
}
const paymentLabels: Record<string, string> = {
  pending: 'registrado, aguardando confirmação',
  confirmed: 'confirmado',
  reversed: 'estornado',
}

const money = (value: unknown) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0))
const when = (value: unknown) => new Date(String(value)).toLocaleString('pt-BR')
const day = (value: unknown) => new Date(`${value}T00:00`).toLocaleDateString('pt-BR')

type Event = {
  key: string
  at: string
  kind: Kind
  title: string
  text: string
  occurrence?: RecordItem
}

type Props = {
  occurrences: RecordItem[]
  agreements: RecordItem[]
  payments: RecordItem[]
  messages?: Message[]
  canManage: boolean
  limit?: number
  onChange: () => void
}

function events(occurrences: RecordItem[], agreements: RecordItem[], payments: RecordItem[], messages: Message[] = []) {
  const list: Event[] = occurrences.map((o) => ({
    key: o.id,
    at: String(o.at || o.created_at),
    kind: o.claim_status ? 'alegacao' : o.promise_date ? 'promessa' : 'acionamento',
    title: resultLabel(o.type),
    text: [
      String(o.description || ''),
      o.result ? resultLabel(o.result) : '',
      o.contact_phone ? `tel. ${o.contact_phone}` : '',
      o.duration_seconds != null ? formatDuration(Number(o.duration_seconds)) : '',
      o.promise_date ? `promessa ${o.promise_amount ? money(o.promise_amount) : "sem valor informado"} em ${day(o.promise_date)}` : '',
      o.callback_at ? `retorno ${when(o.callback_at)}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    occurrence: o,
  }))
  for (const a of agreements) {
    list.push({
      key: a.id,
      at: String(a.created_at),
      kind: 'acordo',
      title: `Acordo ${a.number} criado`,
      text: money(a.total),
    })
    if (a.broken_at)
      list.push({
        key: `${a.id}-quebra`,
        at: String(a.broken_at),
        kind: 'acordo',
        title: `Acordo ${a.number} quebrado`,
        text: String(a.break_note || ''),
      })
  }
  for (const m of messages)
    for (const e of m.events)
      list.push({
        key: `${m.id}-${e.id}`,
        at: e.at,
        kind: 'mensagem',
        title: `E-mail: ${stateLabels[e.state]?.toLowerCase()}`,
        text: [m.subject, `para ${m.contact_value}`, e.detail,
          e.external ? 'depende de confirmação do provedor' : 'registrado pela aplicação'].filter(Boolean).join(' · '),
      })
  for (const p of payments)
    list.push({
      key: p.id,
      at: String(p.confirmed_at || p.created_at),
      kind: 'pagamento',
      title: `Pagamento ${paymentLabels[String(p.status)] ?? p.status}`,
      text: `${money(p.amount)} · ${p.method} · ${p.origin === 'pix_simulado' ? 'Pix simulado conciliado' : 'lançamento interno'}`,
    })
  return list.sort(
    (a, b) =>
      Number(!!b.occurrence?.pinned) - Number(!!a.occurrence?.pinned) || b.at.localeCompare(a.at),
  )
}

export function Timeline(props: Props) {
  const { user } = useAuth()
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('')
  const [error, setError] = useState('')
  const supervisor = ['admin', 'supervisor'].includes(user?.role || '')
  const term = search.trim().toLocaleLowerCase('pt-BR')
  const filtered = events(props.occurrences, props.agreements, props.payments, props.messages).filter(
    (e) =>
      (!kind || e.kind === kind) &&
      (!term || `${e.title} ${e.text}`.toLocaleLowerCase('pt-BR').includes(term)),
  )
  const run = (path: string, body: unknown = {}) =>
    post(path, body)
      .then(props.onChange)
      .catch((err) => setError((err as Error).message))

  return (
    <>
      <div
        style={{ display: 'grid', gridTemplateColumns: '1fr 180px', gap: 8, padding: '10px 12px' }}
      >
        <input
          aria-label="Buscar eventos"
          placeholder="Buscar eventos..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select aria-label="Tipo de evento" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">Todos</option>
          {Object.entries(kinds).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {filtered.length ? (
        <div className="customer-record-timeline">
          {filtered.slice(0, props.limit).map((e) => {
            const o = e.occurrence
            return (
              <div key={e.key}>
                <strong>
                  {when(e.at)} <span>{e.title}</span>
                </strong>
                <p>{e.text}</p>
                {o && (
                  <div className="inline-actions">
                    {Boolean(o.promise_status) && (
                      <span className="pill">{describePromise({ ...o, promise_status: String(o.promise_status) })}</span>
                    )}
                    {Boolean(o.claim_status) && (
                      <span className="pill">{claimLabels[String(o.claim_status)]}</span>
                    )}
                    {supervisor && o.claim_status === 'a_confirmar' && (
                      <>
                        <button
                          className="secondary-button"
                          onClick={() =>
                            void run(`/occurrences/${o.id}/claim`, { status: 'confirmado' })
                          }
                        >
                          Confirmar
                        </button>
                        <button
                          className="secondary-button"
                          onClick={() =>
                            void run(`/occurrences/${o.id}/claim`, { status: 'cancelado' })
                          }
                        >
                          Cancelar alegação
                        </button>
                      </>
                    )}
                    {props.canManage && (
                      <button
                        className="secondary-button"
                        aria-pressed={!!o.pinned}
                        onClick={() => void run(`/occurrences/${o.id}/pin`)}
                      >
                        <Pin size={13} /> {o.pinned ? 'Desafixar' : 'Fixar'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        <p className="customer-record-empty">Nenhum evento encontrado.</p>
      )}
    </>
  )
}
