import { useEffect, useState } from 'react'
import { get, patch, post } from '../../servicos/api'
import type { Contact } from './PainelContatos'

export type MessageEvent = {
  id: string; state: string; at: string; by: string; detail: string; external: boolean; attempt: number
}
export type Message = {
  id: string; contact_id: string; contact_value: string; contract_id: string
  template_key: string; template_version: number; subject: string; body: string
  status: string; attempts: number; events: MessageEvent[]; created_at: string
}
type Template = { key: string; label: string; version: number }

export const stateLabels: Record<string, string> = {
  draft: 'Rascunho', attempted: 'Tentativa de envio', accepted: 'Aceita pelo provedor',
  delivered: 'Entregue', failed: 'Falha', replied: 'Resposta do cliente',
}
const when = (value: string) => new Date(value).toLocaleString('pt-BR')

export function MessagesPanel({ customerId, contacts, contracts, messages, canManage, supervisor, onChange }: {
  customerId: string
  contacts: Contact[]
  contracts: { id: string; number?: unknown }[]
  messages: Message[]
  canManage: boolean
  supervisor: boolean
  onChange: () => void
}) {
  const emails = contacts.filter((c) => c.kind === 'email')
  const free = emails.find((c) => c.active && !c.blocked)
  const [templates, setTemplates] = useState<Template[]>([])
  const [contactId, setContactId] = useState(free?.id ?? '')
  const [contractId, setContractId] = useState('')
  const [template, setTemplate] = useState('')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [editing, setEditing] = useState<{ id: string; subject: string; body: string; contact: string } | null>(null)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  useEffect(() => {
    get<Template[]>('/message-templates').then(setTemplates).catch(() => setTemplates([]))
  }, [])

  const run = async (task: () => Promise<unknown>, done = '') => {
    setError('')
    setInfo('')
    try {
      await task()
      setInfo(done)
      onChange()
    } catch (reason) {
      setError((reason as Error).message)
    }
  }
  const create = () =>
    run(async () => {
      await post(`/customers/${customerId}/messages`, {
        contact_id: contactId, contract_id: contractId, template_key: template,
        subject: template ? '' : subject, body: template ? '' : body,
      })
      setSubject('')
      setBody('')
      setTemplate('')
    }, 'Rascunho criado. Nada foi enviado ainda.')
  const label = (c: Contact) => `${c.value}${c.blocked ? ' (bloqueado)' : ''}${c.active ? '' : ' (inativo)'}`

  return (
    <>
      <p className="customer-record-note">
        Canal piloto: e-mail, com provedor simulado — nenhuma mensagem sai deste ambiente. A aplicação
        prova o rascunho e a tentativa; aceite, entrega, falha e resposta dependem do provedor.
      </p>
      {error && <div className="error-banner" role="alert">{error}</div>}
      {info && <p role="status">{info}</p>}

      {canManage && (
        <fieldset className="selection-list" style={{ maxHeight: 'none', overflow: 'visible' }}>
          <legend>Novo rascunho de e-mail</legend>
          {emails.length === 0 && <p>O cliente não tem e-mail cadastrado.</p>}
          <div className="form-grid">
            <label>Para
              <select value={contactId} onChange={(e) => setContactId(e.target.value)}>
                <option value="">Selecione...</option>
                {emails.map((c) => (
                  <option key={c.id} value={c.id} disabled={!c.active || c.blocked}>{label(c)}</option>
                ))}
              </select>
            </label>
            <label>Contrato (opcional)
              <select value={contractId} onChange={(e) => setContractId(e.target.value)}>
                <option value="">Nenhum</option>
                {contracts.map((c) => <option key={c.id} value={c.id}>{String(c.number || c.id)}</option>)}
              </select>
            </label>
            <label>Modelo
              <select value={template} onChange={(e) => setTemplate(e.target.value)}>
                <option value="">Texto livre</option>
                {templates.map((t) => <option key={t.key} value={t.key}>{t.label} (v{t.version})</option>)}
              </select>
            </label>
          </div>
          {template ? (
            <small>O modelo preenche assunto e texto; você pode editar o rascunho depois.</small>
          ) : (
            <>
              <label>Assunto<input value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} /></label>
              <label>Texto<textarea value={body} rows={4} maxLength={5000} onChange={(e) => setBody(e.target.value)} /></label>
            </>
          )}
          <button type="button" className="primary-button" disabled={!contactId || (!template && (!subject.trim() || !body.trim()))}
            onClick={() => void create()}>Criar rascunho</button>
        </fieldset>
      )}

      {messages.length === 0 && <p className="customer-record-empty">Nenhuma mensagem para este cliente.</p>}
      {[...messages].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((m) => {
        const editable = m.status === 'draft' || m.status === 'failed'
        const isEditing = editing?.id === m.id
        return (
          <article key={m.id} className="customer-record-panel" style={{ padding: 16, marginTop: 12 }} aria-label={`Mensagem ${m.subject}`}>
            <p>
              <strong>{m.subject}</strong> <span className="pill">{stateLabels[m.status]}</span>
              {m.template_key && <small> · modelo {m.template_key} v{m.template_version}</small>}
            </p>
            <p>Para: {m.contact_value}</p>
            {isEditing ? (
              <>
                <label>Para
                  <select value={editing.contact} onChange={(e) => setEditing({ ...editing, contact: e.target.value })}>
                    {emails.map((c) => <option key={c.id} value={c.id} disabled={!c.active || c.blocked}>{label(c)}</option>)}
                  </select>
                </label>
                <label>Assunto<input value={editing.subject} onChange={(e) => setEditing({ ...editing, subject: e.target.value })} /></label>
                <label>Texto<textarea rows={4} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} /></label>
                <button type="button" className="primary-button" onClick={() => void run(async () => {
                  await patch(`/messages/${m.id}`, { subject: editing.subject, body: editing.body, contact_id: editing.contact })
                  setEditing(null)
                }, 'Mensagem atualizada.')}>Salvar</button>{' '}
                <button type="button" className="secondary-button" onClick={() => setEditing(null)}>Cancelar</button>
              </>
            ) : (
              <p style={{ whiteSpace: 'pre-wrap' }}>{m.body}</p>
            )}
            <ul>
              {m.events.map((e) => (
                <li key={e.id}>
                  {when(e.at)} · {stateLabels[e.state]}{e.attempt > 0 && ` (tentativa ${e.attempt})`} · {e.by}
                  {e.detail && ` · ${e.detail}`}
                  {e.external ? ' · depende de confirmação do provedor' : ' · registrado pela aplicação'}
                </li>
              ))}
            </ul>
            <div className="inline-actions">
              {canManage && editable && !isEditing && (
                <>
                  <button type="button" className="secondary-button"
                    onClick={() => setEditing({ id: m.id, subject: m.subject, body: m.body, contact: m.contact_id })}>Editar</button>
                  <button type="button" className="primary-button"
                    onClick={() => void run(() => post(`/messages/${m.id}/send`), m.status === 'failed' ? 'Nova tentativa registrada.' : 'Tentativa registrada.')}>
                    {m.status === 'failed' ? 'Tentar novamente' : 'Enviar'}
                  </button>
                </>
              )}
              {m.status === 'draft' && (
                <a className="secondary-button" href={`mailto:${encodeURIComponent(m.contact_value)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`}>
                  Abrir no aplicativo de e-mail (não registra envio)
                </a>
              )}
              {supervisor && (
                <>
                  {m.status === 'accepted' && (
                    <>
                      <button type="button" className="secondary-button" onClick={() => void run(() => post(`/messages/${m.id}/provider-events`, { event_id: crypto.randomUUID(), type: 'delivered' }))}>Demonstração: entregue</button>
                      <button type="button" className="secondary-button" onClick={() => void run(() => post(`/messages/${m.id}/provider-events`, { event_id: crypto.randomUUID(), type: 'failed', detail: 'Rejeitada após o aceite (simulado)' }))}>Demonstração: falha</button>
                    </>
                  )}
                  {m.status === 'delivered' && (
                    <button type="button" className="secondary-button" onClick={() => void run(() => post(`/messages/${m.id}/provider-events`, { event_id: crypto.randomUUID(), type: 'replied' }))}>Demonstração: resposta</button>
                  )}
                </>
              )}
            </div>
          </article>
        )
      })}
    </>
  )
}
