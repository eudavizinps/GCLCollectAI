import type { PromiseDetails } from './promessas'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Handshake, PhoneCall, Play } from 'lucide-react'
import { ErrorState } from '../../components/shared/EstadosPagina'
import { useAuth } from '../../app/ContextoAutenticacao'
import { get, post, type RecordItem } from '../../servicos/api'

const RESULTS = [
  { code: 'contato_cliente', label: 'Falou com o cliente', contact: true },
  { code: 'promessa', label: 'Promessa de pagamento', contact: true },
  { code: 'retorno', label: 'Pediu retorno', contact: true },
  { code: 'recado', label: 'Recado com terceiro', contact: true },
  { code: 'contestacao', label: 'Contestou a dívida', contact: true },
  { code: 'alega_pagamento', label: 'Alega que já pagou', contact: true },
  { code: 'nao_atendeu', label: 'Não atende', contact: false },
  { code: 'ocupado', label: 'Ocupado', contact: false },
  { code: 'caixa_postal', label: 'Caixa postal', contact: false },
  { code: 'desligado', label: 'Desligado / fora de área', contact: false },
  { code: 'telefone_incorreto', label: 'Número incorreto', contact: false },
]

// códigos gravados fora do atendimento (seed e cadastro genérico)
const OTHER_LABELS: Record<string, string> = {
  ligacao: 'Ligação',
  com_contato: 'Com contato',
  sem_contato: 'Sem contato',
}

export const resultLabel = (code: unknown) =>
  RESULTS.find((r) => r.code === code)?.label ??
  OTHER_LABELS[String(code)] ??
  String(code).replaceAll('_', ' ')

export const formatDuration = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`

export type QueueItem = PromiseDetails & {
  id: string
  name: string
  titles: number
  delay_days: number
  reason: string
}

type Props = {
  customerId: string
  customerName: string
  /** fila, agendamento ou pesquisa */
  origin: string
  titles: RecordItem[]
  phones: string[]
  onSaved: (message: string) => void
}

export function AttendancePanel({
  customerId,
  customerName,
  origin,
  titles,
  phones,
  onSaved,
}: Props) {
  const navigate = useNavigate()
  const fromQueue = origin === 'fila'
  // Vindo da fila o atendimento já começa contando.
  const { user } = useAuth()
  // rascunho por aba do navegador: ir à simulação e voltar não perde o atendimento
  const draftKey = `collectai-atendimento-${user?.id}-${customerId}`
  const [draft] = useState<Record<string, any>>(() => JSON.parse(sessionStorage.getItem(draftKey) || '{}'))
  const [startedAt, setStartedAt] = useState<number | null>(draft.startedAt ?? (fromQueue ? Date.now() : null))
  const [clock, setClock] = useState(Date.now())
  const [type, setType] = useState<string>(draft.type ?? 'contato_cliente')
  const [direction, setDirection] = useState<string>(draft.direction ?? 'ativo')
  const [chosenPhone, setChosenPhone] = useState<string>(draft.chosenPhone ?? '')
  const [description, setDescription] = useState<string>(draft.description ?? '')
  const [promiseDate, setPromiseDate] = useState<string>(draft.promiseDate ?? '')
  const [promiseAmount, setPromiseAmount] = useState<string>(draft.promiseAmount ?? '')
  const [callbackAt, setCallbackAt] = useState<string>(draft.callbackAt ?? '')
  const [titleIds, setTitleIds] = useState<string[]>(draft.titleIds ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // o primeiro da lista vale até o operador escolher outro
  const phone = phones.includes(chosenPhone) ? chosenPhone : phones[0]
  const today = new Date().toLocaleDateString('sv-SE')

  useEffect(() => {
    if (!startedAt) return sessionStorage.removeItem(draftKey)
    sessionStorage.setItem(draftKey, JSON.stringify({ startedAt, type, direction, chosenPhone, description,
      promiseDate, promiseAmount, callbackAt, titleIds }))
  }, [startedAt, type, direction, chosenPhone, description, promiseDate, promiseAmount, callbackAt, titleIds])

  useEffect(() => {
    if (!startedAt) return
    setClock(Date.now())
    const timer = setInterval(() => setClock(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [startedAt])

  const reset = () => {
    setStartedAt(null)
    setType('contato_cliente')
    setDirection('ativo')
    setChosenPhone('')
    setDescription('')
    setPromiseDate('')
    setPromiseAmount('')
    setCallbackAt('')
    setTitleIds([])
    setError('')
  }

  const goNext = async (message = '') => {
    const { items } = await get<{ items: QueueItem[] }>('/queue')
    const next = items[(items.findIndex((item) => item.id === customerId) + 1) % items.length]
    if (!next || next.id === customerId) navigate('/app/cobrancas/fila')
    else navigate(`/app/clientes/${next.id}?origem=fila`, { state: { message } })
  }

  const skip = () => {
    setBusy(true)
    goNext()
      .catch((err) => setError((err as Error).message))
      .finally(() => setBusy(false))
  }

  const finish = async () => {
    if (!startedAt) return
    const result = RESULTS.find((r) => r.code === type) ?? RESULTS[0]
    const seconds = Math.floor((Date.now() - startedAt) / 1000)
    if (result.code === 'promessa' && (!promiseDate || !(Number(promiseAmount) > 0))) {
      setError('Informe a data e o valor da promessa.')
      return
    }
    if (result.code === 'retorno' && !callbackAt) {
      setError('Informe a data e a hora do retorno.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await post('/occurrences', {
        data: {
          customer_id: customerId,
          type: result.code,
          channel: 'telefone',
          description: description.trim() || result.label,
          result: result.contact ? 'com_contato' : 'sem_contato',
          duration_seconds: seconds,
          origin,
          direction,
          ...(phone && { contact_phone: phone }),
          ...(result.code === 'promessa' && {
            promise_date: promiseDate,
            promise_amount: promiseAmount,
          }),
          ...(result.code === 'retorno' && { callback_at: callbackAt }),
          ...((result.code === 'promessa' || result.code === 'alega_pagamento') &&
            titleIds.length > 0 && { receivable_ids: titleIds }),
        },
      })
      const message = `Acionamento de ${customerName} registrado (${formatDuration(seconds)}).`
      reset()
      if (fromQueue) await goNext(message)
      else onSaved(message)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const picksTitles = type === 'promessa' || type === 'alega_pagamento'
  const elapsed = startedAt ? Math.max(0, Math.floor((clock - startedAt) / 1000)) : 0

  return (
    <section className="customer-record-panel" style={{ marginBottom: 18 }}>
      <div className="customer-record-panel-heading">
        <h2>
          <PhoneCall size={21} /> Atendimento
        </h2>
        {startedAt && <span>Em atendimento · {formatDuration(elapsed)}</span>}
      </div>
      <div style={{ padding: 16 }}>
        {error && <ErrorState message={error} />}
        {startedAt && (
          <div className="form-grid">
            <label>
              Resultado
              <select value={type} onChange={(e) => setType(e.target.value)}>
                {[true, false].map((contact) => (
                  <optgroup key={String(contact)} label={contact ? 'Com contato' : 'Sem contato'}>
                    {RESULTS.filter((r) => r.contact === contact).map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label>
              Ligação
              <select value={direction} onChange={(e) => setDirection(e.target.value)}>
                <option value="ativo">Ativa (nós ligamos)</option>
                <option value="receptivo">Receptiva (cliente ligou)</option>
              </select>
            </label>
            {phones.length > 0 && (
              <label>
                Telefone usado
                <select value={phone} onChange={(e) => setChosenPhone(e.target.value)}>
                  {phones.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {type === 'promessa' && (
              <>
                <label>
                  Data da promessa
                  <input
                    type="date"
                    min={today}
                    value={promiseDate}
                    onChange={(e) => setPromiseDate(e.target.value)}
                  />
                </label>
                <label>
                  Valor prometido
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={promiseAmount}
                    onChange={(e) => setPromiseAmount(e.target.value)}
                  />
                </label>
              </>
            )}
            {type === 'retorno' && (
              <label>
                Retornar em
                <input
                  type="datetime-local"
                  min={`${today}T00:00`}
                  value={callbackAt}
                  onChange={(e) => setCallbackAt(e.target.value)}
                />
              </label>
            )}
            {picksTitles && titles.length > 0 && (
              <fieldset className="wide selection-list">
                <legend>Títulos (opcional)</legend>
                {titles.map((title) => (
                  <label key={title.id}>
                    <input
                      type="checkbox"
                      checked={titleIds.includes(title.id)}
                      onChange={(e) =>
                        setTitleIds(
                          e.target.checked
                            ? [...titleIds, title.id]
                            : titleIds.filter((id) => id !== title.id),
                        )
                      }
                    />
                    <span>
                      {String(title.number)} · venc.{' '}
                      {new Date(`${title.due_date}T00:00`).toLocaleDateString('pt-BR')}
                    </span>
                    <strong>
                      {Number(title.balance).toLocaleString('pt-BR', {
                        style: 'currency',
                        currency: 'BRL',
                      })}
                    </strong>
                  </label>
                ))}
              </fieldset>
            )}
            <label className="wide">
              Descrição (opcional)
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Registre o que aconteceu no atendimento..."
              />
            </label>
          </div>
        )}
        <div className="form-actions">
          <button
            className="secondary-button"
            onClick={() => navigate(`/app/negociacoes/nova?customer_id=${customerId}`)}
          >
            <Handshake size={16} /> Negociar
          </button>
          {fromQueue && (
            <button className="secondary-button" disabled={busy} onClick={skip}>
              Pular cliente
            </button>
          )}
          {startedAt ? (
            <>
              <button className="secondary-button" disabled={busy} onClick={reset}>
                Cancelar
              </button>
              <button className="primary-button" disabled={busy} onClick={() => void finish()}>
                {busy ? 'Salvando...' : fromQueue ? 'Finalizar e próximo' : 'Finalizar acionamento'}
              </button>
            </>
          ) : (
            <button className="primary-button" onClick={() => setStartedAt(Date.now())}>
              <Play size={16} /> Iniciar atendimento
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
