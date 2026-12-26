import { useCallback, useEffect, useState } from 'react'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { ErrorState, LoadingState } from '../../components/shared/EstadosPagina'
import { useAuth } from '../../app/ContextoAutenticacao'
import { get, patch, post } from '../../servicos/api'
import { NegotiationCustomerPicker } from './SeletorClienteNegociacao'

type Campaign = {
  id: string
  name: string
  creditor_id: string
  valid_from: string
  valid_to: string
  delay_from: number
  delay_to: number | null
  precedence: number
  overrides: Record<string, string>
  version: number
  status: 'active' | 'inactive'
}
type Listing = { campaigns: Campaign[]; creditors: { id: string; name: string }[] }
type Side = {
  campaign: { id: string; name: string; version: number; status: string } | null
  titles: { receivable_id: string; number: string; applied: boolean; reason: string; updated: string }[]
  updated: string
  limits: Record<string, string>
}
type Comparison = { calc_date: string; a: Side; b: Side }
type TitleOption = { id: string; number: string; due_date: string; balance: string; unavailable: string }

const fields: [string, string][] = [
  ['fine_pct', 'Multa (%)'],
  ['interest_pct', 'Juros ao mês (%)'],
  ['fees_pct', 'Honorários (%)'],
  ['max_discount_principal', 'Desconto máx. principal (%)'],
  ['max_discount_fine', 'Desconto máx. multa (%)'],
  ['max_discount_interest', 'Desconto máx. juros (%)'],
  ['max_discount_fees', 'Desconto máx. honorários (%)'],
  ['min_down_pct', 'Entrada mínima (%)'],
  ['max_installments', 'Máximo de parcelas'],
  ['min_installment', 'Parcela mínima (R$)'],
]
const labelOf = Object.fromEntries(fields)
const brl = (value: unknown) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0))
const day = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR')
const empty = {
  name: '', creditor_id: '', valid_from: '', valid_to: '', delay_from: '0', delay_to: '', precedence: '0',
  overrides: {} as Record<string, string>,
}

function ComparePanel({ campaigns }: { campaigns: Campaign[] }) {
  const [customerId, setCustomerId] = useState('')
  const [titles, setTitles] = useState<TitleOption[]>([])
  const [chosen, setChosen] = useState<string[]>([])
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [calcDate, setCalcDate] = useState('')
  const [result, setResult] = useState<Comparison | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    setTitles([])
    setChosen([])
    setResult(null)
    if (!customerId) return
    get<{ titles: TitleOption[] }>(`/customers/${encodeURIComponent(customerId)}/negotiation-titles`)
      .then((data) => setTitles(data.titles.filter((t) => !t.unavailable)))
      .catch((reason) => setError(reason.message))
  }, [customerId])

  const compare = async () => {
    setError('')
    try {
      setResult(await post<Comparison>('/campaigns/compare', {
        customer_id: customerId, receivable_ids: chosen, campaign_a: a, campaign_b: b,
        calc_date: calcDate || null,
      }))
    } catch (reason) {
      setResult(null)
      setError((reason as Error).message)
    }
  }
  const options = (
    <>
      <option value="">Regra do credor (sem campanha)</option>
      {campaigns.map((c) => (
        <option key={c.id} value={c.id}>{c.name} (v{c.version}{c.status === 'inactive' ? ', inativa' : ''})</option>
      ))}
    </>
  )
  const side = (title: string, data: Side) => (
    <section className="panel" aria-label={title}>
      <h3>{title}: {data.campaign ? `${data.campaign.name} v${data.campaign.version}` : 'Regra do credor'}</h3>
      <p>Valor atualizado dos títulos: <strong>{brl(data.updated)}</strong></p>
      <p>
        Até {Number(data.limits.max_installments)} parcelas de no mínimo {brl(data.limits.min_installment)};
        entrada mínima {Number(data.limits.min_down_pct)}%. Desconto máximo: principal{' '}
        {Number(data.limits.max_discount_principal)}%, multa {Number(data.limits.max_discount_fine)}%, juros{' '}
        {Number(data.limits.max_discount_interest)}%, honorários {Number(data.limits.max_discount_fees)}%.
      </p>
      <ul>
        {data.titles.map((t) => (
          <li key={t.receivable_id}>
            {t.number}: {t.applied ? 'campanha aplicada' : t.reason} · {brl(t.updated)}
          </li>
        ))}
      </ul>
    </section>
  )

  return (
    <section className="panel" aria-label="Comparar políticas">
      <h2>Comparar duas políticas</h2>
      <p>Escolha um cliente e os títulos. Nada é gravado; campanhas inativas também podem ser testadas.</p>
      {!customerId && <NegotiationCustomerPicker onChoose={setCustomerId} />}
      {customerId && (
        <>
          <button type="button" className="secondary-button" onClick={() => setCustomerId('')}>
            Trocar cliente
          </button>
          <fieldset className="selection-list">
            <legend>Títulos</legend>
            {titles.length === 0 && <p>Nenhum título disponível.</p>}
            {titles.map((t) => (
              <label key={t.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(t.id)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, t.id] : chosen.filter((id) => id !== t.id))}
                />{' '}
                {t.number} · venc. {day(t.due_date)} · {brl(t.balance)}
              </label>
            ))}
          </fieldset>
          <div className="form-grid">
            <label>Política A<select value={a} onChange={(e) => setA(e.target.value)}>{options}</select></label>
            <label>Política B<select value={b} onChange={(e) => setB(e.target.value)}>{options}</select></label>
            <label>Data do cálculo (opcional)
              <input type="date" value={calcDate} onChange={(e) => setCalcDate(e.target.value)} />
            </label>
          </div>
          <button type="button" className="primary-button" disabled={!chosen.length} onClick={() => void compare()}>
            Comparar
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <div role="status">
          <p>Cálculo em {day(result.calc_date)}.</p>
          {side('A', result.a)}
          {side('B', result.b)}
        </div>
      )}
    </section>
  )
}

export function CampaignsPage() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const [data, setData] = useState<Listing | null>(null)
  const [form, setForm] = useState(empty)
  const [editing, setEditing] = useState('')
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const load = useCallback(async () => {
    try {
      setData(await get<Listing>('/campaigns'))
    } catch (reason) {
      setError((reason as Error).message)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const act = async (task: () => Promise<string>) => {
    setError('')
    setMessage('')
    try {
      setMessage(await task())
      await load()
    } catch (reason) {
      setError((reason as Error).message)
    }
  }

  const edit = (c: Campaign) => {
    setEditing(c.id)
    setOpen(true)
    setForm({
      name: c.name, creditor_id: c.creditor_id, valid_from: c.valid_from, valid_to: c.valid_to,
      delay_from: String(c.delay_from), delay_to: c.delay_to === null ? '' : String(c.delay_to),
      precedence: String(c.precedence), overrides: { ...c.overrides },
    })
  }
  const close = () => {
    setOpen(false)
    setEditing('')
    setForm(empty)
  }
  const save = () =>
    act(async () => {
      const overrides = Object.fromEntries(Object.entries(form.overrides).filter(([, v]) => v.trim() !== ''))
      const body = {
        name: form.name, creditor_id: form.creditor_id, valid_from: form.valid_from,
        valid_to: form.valid_to || null, delay_from: Number(form.delay_from),
        delay_to: form.delay_to === '' ? null : Number(form.delay_to),
        precedence: Number(form.precedence), overrides,
      }
      if (editing) {
        await patch(`/campaigns/${editing}`, {
          ...body, clear_valid_to: !form.valid_to, clear_delay_to: form.delay_to === '',
        })
      } else {
        await post('/campaigns', body)
      }
      close()
      return editing
        ? 'Campanha salva. Mudanças nas condições geram uma nova versão; propostas já feitas não mudam.'
        : 'Campanha criada como inativa. Compare e ative quando estiver pronta.'
    })
  const toggle = (c: Campaign) =>
    act(async () => {
      const status = c.status === 'active' ? 'inactive' : 'active'
      await post(`/campaigns/${c.id}/status`, { status })
      return status === 'active' ? 'Campanha ativada.' : 'Campanha desativada.'
    })

  const creditorName = (id: string) => data?.creditors.find((c) => c.id === id)?.name || 'Todos os credores'
  const set = (key: keyof typeof empty, value: string) => setForm({ ...form, [key]: value })

  return (
    <>
      <PageHeader
        eyebrow="FINANCEIRO / POLÍTICA"
        title="Campanhas"
        description="Condições por credor, faixa de atraso e vigência que se sobrepõem à regra do credor."
        actions={isAdmin && !open ? (
          <button className="primary-button" onClick={() => setOpen(true)}>Nova campanha</button>
        ) : undefined}
      />
      {error && <ErrorState message={error} />}
      {message && <p role="status">{message}</p>}
      <p className="limits-note">
        Quando mais de uma campanha ativa vale para o mesmo título, vence a de maior precedência; em
        empate, a de credor específico e, depois, a mais recente. Em propostas com vários títulos vale o
        limite mais apertado entre eles.
      </p>

      {open && isAdmin && (
        <section className="panel" aria-label="Formulário da campanha">
          <h2>{editing ? 'Editar campanha' : 'Nova campanha'}</h2>
          <div className="form-grid">
            <label>Nome<input value={form.name} maxLength={80} onChange={(e) => set('name', e.target.value)} /></label>
            <label>Credor
              <select value={form.creditor_id} onChange={(e) => set('creditor_id', e.target.value)}>
                <option value="">Todos os credores</option>
                {data?.creditors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label>Início da vigência<input type="date" value={form.valid_from} onChange={(e) => set('valid_from', e.target.value)} /></label>
            <label>Fim da vigência (opcional)<input type="date" value={form.valid_to} onChange={(e) => set('valid_to', e.target.value)} /></label>
            <label>Atraso mínimo (dias)<input type="number" min={0} value={form.delay_from} onChange={(e) => set('delay_from', e.target.value)} /></label>
            <label>Atraso máximo (dias, opcional)<input type="number" min={0} value={form.delay_to} onChange={(e) => set('delay_to', e.target.value)} /></label>
            <label>Precedência (0 a 100)<input type="number" min={0} max={100} value={form.precedence} onChange={(e) => set('precedence', e.target.value)} /></label>
          </div>
          <fieldset className="selection-list">
            <legend>Condições que a campanha substitui (vazio = mantém a regra do credor)</legend>
            <div className="form-grid">
              {fields.map(([key, label]) => (
                <label key={key}>{label}
                  <input
                    inputMode="decimal"
                    value={form.overrides[key] ?? ''}
                    onChange={(e) => setForm({ ...form, overrides: { ...form.overrides, [key]: e.target.value } })}
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <div className="form-actions">
            <button type="button" className="secondary-button" onClick={close}>Cancelar</button>
            <button type="button" className="primary-button" disabled={!form.name.trim() || !form.valid_from} onClick={() => void save()}>
              Salvar campanha
            </button>
          </div>
        </section>
      )}

      {!data && !error && <LoadingState />}
      {data?.campaigns.length === 0 && <p>Nenhuma campanha cadastrada.</p>}
      {data?.campaigns.map((c) => (
        <article key={c.id} className="panel" aria-label={`Campanha ${c.name}`}>
          <h3>{c.name} · versão {c.version} · {c.status === 'active' ? 'ativa' : 'inativa'}</h3>
          <p>
            {creditorName(c.creditor_id)} · vigência {day(c.valid_from)} {c.valid_to ? `a ${day(c.valid_to)}` : 'sem fim'} ·
            atraso de {c.delay_from} {c.delay_to === null ? 'dias em diante' : `a ${c.delay_to} dias`} · precedência {c.precedence}
          </p>
          <p>
            Condições: {Object.entries(c.overrides).map(([k, v]) => `${labelOf[k] || k} = ${v}`).join('; ')}
          </p>
          {isAdmin && (
            <div className="inline-actions">
              <button type="button" className="secondary-button" onClick={() => edit(c)}>Editar</button>
              <button type="button" className="secondary-button" onClick={() => void toggle(c)}>
                {c.status === 'active' ? 'Desativar' : 'Ativar'}
              </button>
            </div>
          )}
        </article>
      ))}

      {data && <ComparePanel campaigns={data.campaigns} />}
    </>
  )
}
