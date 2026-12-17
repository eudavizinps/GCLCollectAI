import { useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  Copy,
  Download,
  MessageCircle,
  MessagesSquare,
  ScanSearch,
  BarChart3,
  Sparkles,
} from 'lucide-react'
import { PageHeader } from '../../components/shared/CabecalhoPagina'
import { ErrorState } from '../../components/shared/EstadosPagina'
import { downloadCsv, get, post, type Paged, type RecordItem } from '../../servicos/api'
import { useAuth } from '../../app/ContextoAutenticacao'
import { NegotiationCustomerPicker } from '../financeiro/SeletorClienteNegociacao'
import { AgentResultView, asText, brl, day, type AgentResult } from './ResultadoAgente'

type Selection = {
  customer: { id: string; name: string }
  titles: { id: string; number: string; balance: string; due_date: string; unavailable: string }[]
}
type Scenario = { discount_pct: string; installments: string; down_payment: string }
const emptyScenario = { discount_pct: '', installments: '', down_payment: '' }

const agents = [
  {
    slug: 'analise',
    name: 'Analista de cobrança',
    description: 'Leia títulos, histórico e pontos de atenção.',
    icon: ScanSearch,
    api: 'analyze-customer',
  },
  {
    slug: 'negociacao',
    name: 'Assistente de negociação',
    description: 'Sugestões baseadas no simulador financeiro oficial.',
    icon: MessagesSquare,
    api: 'suggest-negotiation',
  },
  {
    slug: 'comunicacao',
    name: 'Comunicação inteligente',
    description: 'Rascunhos cordiais para cada momento.',
    icon: MessageCircle,
    api: 'generate-message',
  },
  {
    slug: 'gerencial',
    name: 'Analista gerencial',
    description: 'Respostas sobre os indicadores da empresa.',
    icon: BarChart3,
    api: 'management-query',
  },
]

export function AIPage() {
  const { user } = useAuth()
  const path = useLocation().pathname
  const [params] = useSearchParams()
  const availableAgents =
    user?.role === 'operator' ? agents.filter((agent) => agent.slug !== 'gerencial') : agents
  const current = availableAgents.find((agent) => path.endsWith('/' + agent.slug))
  const [selection, setSelection] = useState<Selection | null>(null)
  const [titleIds, setTitleIds] = useState<string[]>([])
  const [scenarios, setScenarios] = useState<Scenario[]>([emptyScenario, emptyScenario])
  const [message, setMessage] = useState('')
  const [executions, setExecutions] = useState<RecordItem[]>([])
  const [status, setStatus] = useState('Modo demonstrativo')
  const [customerId, setCustomerId] = useState(params.get('customer_id') || '')
  const [question, setQuestion] = useState('Qual foi o valor recuperado?')
  const [messageType, setMessageType] = useState('primeiro_contato')
  const [channel, setChannel] = useState('email')
  const [result, setResult] = useState<RecordItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    setSelection(null)
    setTitleIds([])
    if (!customerId) return
    let active = true
    get<Selection>(`/customers/${encodeURIComponent(customerId)}/negotiation-titles`)
      .then((data) => { if (active) setSelection(data) })
      .catch((err) => { if (active) setError(err.message) })
    return () => { active = false }
  }, [customerId])
  // parâmetro novo invalida o resultado anterior
  useEffect(() => {
    setResult(null)
    setError('')
  }, [path, customerId, messageType, titleIds, scenarios])
  useEffect(() => {
    get<Paged<RecordItem>>('/ai_executions?size=20')
      .then((data) => setExecutions(data.items))
      .catch(() => {})
    get<{ mode: string }>('/ai/status')
      .then((data) => setStatus(data.mode))
      .catch(() => {})
  }, [result])
  const proposing = current?.slug === 'negociacao' || (current?.slug === 'comunicacao' && messageType === 'proposta')
  const scenarioCount = current?.slug === 'negociacao' ? 2 : 1
  // cenário sem número de parcelas fica com a sugestão do servidor
  const requested = scenarios
    .slice(0, scenarioCount)
    .filter((s) => s.installments)
    .map((s) => ({
      installments: Number(s.installments),
      ...(s.discount_pct && { discount_pct: s.discount_pct }),
      ...(s.down_payment && { down_payment: s.down_payment }),
    }))
  const execute = async () => {
    if (!current) return
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const execution = await post<RecordItem>(`/ai/${current.api}`, {
        customer_id: customerId || null,
        question,
        message_type: messageType,
        channel,
        receivable_ids: titleIds,
        scenarios: proposing ? requested : [],
      })
      setMessage(String((execution.result as AgentResult).message || ''))
      setResult(execution)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const output = result?.result as AgentResult | undefined
  const content = output ? asText(output, message) : ''
  const copy = async () => {
    await navigator.clipboard.writeText(content)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  if (!current)
    return (
      <>
        <div className="ai-hero">
          <div className="eyebrow">GCL TECHNOLOGY / ARTIFICIAL INTELLIGENCE</div>
          <h1>
            CollectAI
            <br />
            <em>Intelligence.</em>
          </h1>
          <p>Inteligência aplicada a cada etapa da recuperação.</p>
          <span className="mode-pill">
            <Sparkles size={15} /> {status}
          </span>
        </div>
        <div className="ai-card-grid">
          {availableAgents.map((agent) => (
            <Link className="ai-agent-card" to={`/app/ia/${agent.slug}`} key={agent.slug}>
              <span className="agent-icon">
                <agent.icon size={26} />
              </span>
              <h2>{agent.name}</h2>
              <p>{agent.description}</p>
              <span>
                Explorar agente <ArrowRight size={16} />
              </span>
            </Link>
          ))}
        </div>
        <div className="panel">
          <div className="panel-heading">
            <h2>Execuções recentes</h2>
          </div>
          {executions.length ? (
            executions.slice(0, 5).map((execution) => (
              <div className="history-row" key={execution.id}>
                <span className="mode-pill">DEMO</span>
                <strong>{String(execution.agent)}</strong>
                <span>{new Date(String(execution.created_at)).toLocaleString('pt-BR')}</span>
              </div>
            ))
          ) : (
            <p>Sem execuções recentes.</p>
          )}
        </div>
      </>
    )
  return (
    <>
      <PageHeader
        eyebrow="INTELIGÊNCIA / MODO DEMONSTRATIVO"
        title={current.name}
        description={current.description}
        actions={
          <Link className="secondary-button" to="/app/ia">
            Voltar à central
          </Link>
        }
      />
      <div className="ai-workspace">
        <section className="panel">
          <div className="panel-heading">
            <h2>Parâmetros da análise</h2>
            <span className="mode-pill">{status}</span>
          </div>
          <div className="form-grid">
            {current.slug !== 'gerencial' && (
              <div className="wide">
                {customerId ? (
                  <div className="inline-actions">
                    <strong>{selection?.customer.name || 'Carregando cliente…'}</strong>
                    <button type="button" className="secondary-button" onClick={() => setCustomerId('')}>
                      Trocar cliente
                    </button>
                  </div>
                ) : (
                  <NegotiationCustomerPicker onChoose={setCustomerId} />
                )}
              </div>
            )}
            {current.slug === 'gerencial' && (
              <label className="wide">
                Pergunta
                <textarea rows={4} value={question} onChange={(e) => setQuestion(e.target.value)} />
              </label>
            )}
            {current.slug === 'comunicacao' && (
              <>
                <label>
                  Tipo
                  <select value={messageType} onChange={(e) => setMessageType(e.target.value)}>
                    {[
                      'primeiro_contato',
                      'lembrete',
                      'proposta',
                      'confirmacao',
                      'vencimento',
                      'retorno',
                    ].map((item) => (
                      <option key={item} value={item}>
                        {item.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Canal
                  <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                    <option value="email">E-mail</option>
                    <option value="whatsapp">WhatsApp (rascunho)</option>
                    <option value="sms">SMS (rascunho)</option>
                  </select>
                </label>
              </>
            )}
          </div>
          {current.slug !== 'gerencial' && current.slug !== 'analise' && selection && (
            <>
              <h3>Títulos (nenhum marcado = todos os disponíveis)</h3>
              <div className="selection-list">
                {selection.titles.map((t) => (
                  <label key={t.id}>
                    <input
                      type="checkbox"
                      disabled={Boolean(t.unavailable)}
                      checked={titleIds.includes(t.id)}
                      onChange={(e) =>
                        setTitleIds(e.target.checked ? [...titleIds, t.id] : titleIds.filter((id) => id !== t.id))
                      }
                    />
                    <span>
                      {t.number} · Venc. {day(t.due_date)}
                      {t.unavailable && ` · ${t.unavailable}`}
                    </span>
                    <strong>{brl(t.balance)}</strong>
                  </label>
                ))}
              </div>
            </>
          )}
          {proposing &&
            scenarios.slice(0, scenarioCount).map((scenario, index) => (
              <fieldset key={index} className="form-grid" style={{ border: '1px solid var(--border)', borderRadius: 8 }}>
                <legend>Cenário {index + 1} (vazio = sugestão do sistema)</legend>
                {(
                  [
                    ['installments', 'Parcelas'],
                    ['discount_pct', 'Desconto (%)'],
                    ['down_payment', 'Entrada (R$)'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      type="number"
                      min={key === 'installments' ? 1 : 0}
                      step={key === 'installments' ? 1 : 0.01}
                      value={scenario[key]}
                      onChange={(e) =>
                        setScenarios(scenarios.map((s, i) => (i === index ? { ...s, [key]: e.target.value } : s)))
                      }
                    />
                  </label>
                ))}
              </fieldset>
            ))}
          <button
            className="primary-button full"
            disabled={busy || (current.slug !== 'gerencial' && !customerId)}
            onClick={() => void execute()}
          >
            <Sparkles size={17} />
            {busy ? 'Processando...' : 'Executar análise'}
          </button>
          <p className="helper-text">
            Regras determinísticas. Nenhum LLM externo é acionado e nenhuma comunicação é enviada.
          </p>
        </section>
        <section className="panel ai-result">
          <div className="panel-heading">
            <h2>Resultado</h2>
            {result && (
              <div className="inline-actions">
                <button className="icon-button" title="Copiar" onClick={() => void copy()}>
                  <Copy size={17} />
                </button>
                <button
                  className="icon-button"
                  title="Exportar"
                  onClick={() => downloadCsv(`analise-${current.slug}.csv`, [{ result: content }])}
                >
                  <Download size={17} />
                </button>
              </div>
            )}
          </div>
          {error && <ErrorState message={error} />}{' '}
          {result ? (
            <>
              <div className="success-banner">Resultado demonstrativo registrado no histórico.</div>
              <AgentResultView result={output!} message={message} onMessage={setMessage} />
              {copied && <span className="helper-text">Copiado para a área de transferência.</span>}
            </>
          ) : (
            <div className="state-panel">
              <Sparkles size={34} />
              Selecione os parâmetros e execute o agente.
            </div>
          )}
        </section>
      </div>
      <div className="panel">
        <div className="panel-heading">
          <h2>Histórico do agente</h2>
        </div>
        {executions
          .filter((item) => item.agent === current.api)
          .slice(0, 5)
          .map((item) => (
            <div className="history-row" key={item.id}>
              <span>{new Date(String(item.created_at)).toLocaleString('pt-BR')}</span>
              <strong>{String(item.mode).toUpperCase()}</strong>
            </div>
          ))}
      </div>
    </>
  )
}
