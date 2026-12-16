import { useState, type FormEvent } from 'react'
import { patch } from '../../servicos/api'

export type Contact = {
  id: string
  kind: 'phone' | 'email' | 'address'
  value: string
  label: string
  active: boolean
  is_contact: boolean
  whatsapp: boolean
  blocked: boolean
  city?: string
  state?: string
  zip_code?: string
}

export type Reference = {
  id: string
  relation: string
  name: string
  document: string
  phone: string
  active: boolean
}

const kindLabels = { phone: 'Telefone', email: 'E-mail', address: 'Endereço' }
const relationLabels: Record<string, string> = {
  avalista: 'Avalista',
  conjuge: 'Cônjuge',
  fiador: 'Fiador',
  devedor_solidario: 'Devedor solidário',
  socio: 'Sócio',
  representante: 'Representante',
  responsavel: 'Responsável',
  procurador: 'Procurador',
  mae: 'Mãe',
  pai: 'Pai',
  vizinho: 'Vizinho',
  outros: 'Outros',
}

export const usablePhones = (contacts: Contact[]) =>
  contacts.filter((c) => c.kind === 'phone' && c.active && !c.blocked)

const fullAddress = (c: Contact) =>
  [c.value, c.city, c.state, c.zip_code].filter(Boolean).join(', ')

function href(contact: Contact) {
  if (contact.kind === 'phone') return `tel:${contact.value.replace(/\D/g, '')}`
  if (contact.kind === 'email') return `mailto:${contact.value}`
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddress(contact))}`
}

function useSave(customerId: string, onSaved: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (data: unknown) => {
    setBusy(true)
    setError('')
    try {
      await patch(`/customers/${customerId}`, { data })
      onSaved()
      return true
    } catch (reason) {
      setError((reason as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, save }
}

type ContactProps = {
  customerId: string
  contacts: Contact[]
  canManage: boolean
  canUnblock: boolean
  onSaved: () => void
}

const emptyContact = {
  id: '',
  kind: 'phone',
  value: '',
  label: '',
  city: '',
  state: '',
  zip_code: '',
}

export function ContactList({
  customerId,
  contacts,
  canManage,
  canUnblock,
  onSaved,
}: ContactProps) {
  const [form, setForm] = useState<typeof emptyContact | null>(null)
  const { busy, error, save } = useSave(customerId, onSaved)

  const change = (id: string, changes: Partial<Contact>) =>
    save({ contacts: contacts.map((c) => (c.id === id ? { ...c, ...changes } : c)) })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!form) return
    const { id, ...fields } = form
    const next = id
      ? contacts.map((c) => (c.id === id ? { ...c, ...fields } : c))
      : [...contacts, { ...fields, active: true }]
    if (await save({ contacts: next })) setForm(null)
  }

  const input = (key: keyof typeof emptyContact, label: string) => (
    <label>
      {label}
      <input
        value={form?.[key] ?? ''}
        onChange={(e) => setForm({ ...form!, [key]: e.target.value })}
      />
    </label>
  )

  return (
    <div style={{ padding: 12 }}>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {(['phone', 'email', 'address'] as const).flatMap((kind) =>
        contacts
          .filter((c) => c.kind === kind)
          .map((c) => (
            <div key={c.id} style={{ padding: '8px 0', opacity: c.active ? 1 : 0.55 }}>
              <div className="inline-actions">
                <strong>{kind === 'address' ? fullAddress(c) : c.value}</strong>
                <span>
                  {kindLabels[kind]}
                  {c.label && ` · ${c.label}`}
                </span>
                {c.is_contact && <span className="pill">É contato</span>}
                {c.whatsapp && <span className="pill">WhatsApp</span>}
                {c.blocked && <span className="pill">Bloqueado</span>}
                {!c.active && <span className="pill">Inativo</span>}
              </div>
              {canManage && (
                <div className="inline-actions">
                  {c.active && !c.blocked && (
                    <a
                      className="text-button"
                      href={href(c)}
                      target={kind === 'address' ? '_blank' : undefined}
                      rel="noreferrer"
                    >
                      {kind === 'phone' ? 'Ligar' : kind === 'email' ? 'Enviar' : 'Mapa'}
                    </a>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => setForm({ ...emptyContact, ...c })}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void change(c.id, { is_contact: !c.is_contact })}
                  >
                    {c.is_contact ? 'Desmarcar contato' : 'Marcar contato'}
                  </button>
                  {kind === 'phone' && (
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => void change(c.id, { whatsapp: !c.whatsapp })}
                    >
                      {c.whatsapp ? 'Sem WhatsApp' : 'Tem WhatsApp'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void change(c.id, { active: !c.active })}
                  >
                    {c.active ? 'Inativar' : 'Reativar'}
                  </button>
                  {(!c.blocked || canUnblock) && (
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy}
                      onClick={() => void change(c.id, { blocked: !c.blocked })}
                    >
                      {c.blocked ? 'Desbloquear' : 'Bloquear'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )),
      )}
      {!contacts.length && <p className="customer-record-empty">Nenhum contato.</p>}
      {canManage && !form && (
        <button type="button" className="secondary-button" onClick={() => setForm(emptyContact)}>
          Novo contato
        </button>
      )}
      {form && (
        <form className="customer-record-contact-form" onSubmit={submit}>
          <label>
            Tipo
            <select
              value={form.kind}
              disabled={!!form.id}
              onChange={(e) => setForm({ ...form, kind: e.target.value })}
            >
              {Object.entries(kindLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {input('value', form.kind === 'address' ? 'Logradouro e número' : 'Contato')}
          {form.kind === 'address' && (
            <>
              {input('city', 'Cidade')}
              {input('state', 'UF')}
              {input('zip_code', 'CEP')}
            </>
          )}
          {input('label', 'Observação (ex.: trabalho)')}
          <button className="primary-button" disabled={busy}>
            Salvar contato
          </button>
          <button type="button" className="secondary-button" onClick={() => setForm(null)}>
            Cancelar
          </button>
        </form>
      )}
    </div>
  )
}

type ReferenceProps = {
  customerId: string
  references: Reference[]
  canManage: boolean
  onSaved: () => void
}

const emptyReference = { relation: 'avalista', name: '', document: '', phone: '' }

export function ReferenceList({ customerId, references, canManage, onSaved }: ReferenceProps) {
  const [form, setForm] = useState<typeof emptyReference | null>(null)
  const { busy, error, save } = useSave(customerId, onSaved)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (form && (await save({ references: [...references, { ...form, active: true }] })))
      setForm(null)
  }

  const input = (key: keyof typeof emptyReference, label: string) => (
    <label>
      {label}
      <input
        required={key === 'name'}
        value={form?.[key] ?? ''}
        onChange={(e) => setForm({ ...form!, [key]: e.target.value })}
      />
    </label>
  )

  return (
    <div style={{ padding: 12 }}>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {references.map((r) => (
        <div
          key={r.id}
          className="inline-actions"
          style={{ padding: '6px 0', opacity: r.active ? 1 : 0.55 }}
        >
          <strong>{r.name}</strong>
          <span>
            {[relationLabels[r.relation], r.phone, r.document].filter(Boolean).join(' · ')}
          </span>
          {canManage && (
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() =>
                void save({
                  references: references.map((item) =>
                    item.id === r.id ? { ...item, active: !item.active } : item,
                  ),
                })
              }
            >
              {r.active ? 'Inativar' : 'Reativar'}
            </button>
          )}
        </div>
      ))}
      {!references.length && <p className="customer-record-empty">Nenhuma referência.</p>}
      {canManage && !form && (
        <button type="button" className="secondary-button" onClick={() => setForm(emptyReference)}>
          Nova referência
        </button>
      )}
      {form && (
        <form className="customer-record-contact-form" onSubmit={submit}>
          <label>
            Vínculo
            <select
              value={form.relation}
              onChange={(e) => setForm({ ...form, relation: e.target.value })}
            >
              {Object.entries(relationLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {input('name', 'Nome')}
          {input('phone', 'Telefone')}
          {input('document', 'CPF / CNPJ')}
          <button className="primary-button" disabled={busy}>
            Salvar referência
          </button>
          <button type="button" className="secondary-button" onClick={() => setForm(null)}>
            Cancelar
          </button>
        </form>
      )}
    </div>
  )
}
