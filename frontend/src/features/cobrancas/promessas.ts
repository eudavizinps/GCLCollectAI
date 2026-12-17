export const promiseLabels: Record<string, string> = {
  pending: 'Em aberto', kept: 'Cumprida no prazo', broken: 'Vencida sem pagamento',
  partial: 'Parcial', late: 'Regularizada após o prazo', review: 'Valor a revisar',
}

export type PromiseDetails = {
  promise_status?: string
  promise_remaining?: string | null
  promise_paid?: string
  promise_overdue?: boolean
  promise_review?: boolean
  promise_replaced?: boolean
}

const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

export function describePromise(row: PromiseDetails) {
  if (!row.promise_status) return ''
  return [
    promiseLabels[row.promise_status],
    row.promise_status === 'partial' && row.promise_overdue && 'vencida',
    row.promise_remaining != null && `atribuído ${currency.format(Number(row.promise_paid))}`,
    row.promise_remaining != null && `restante ${currency.format(Number(row.promise_remaining))}`,
    row.promise_review && 'revisar vínculo ou valor',
    row.promise_replaced && 'substituída por nova promessa',
  ].filter(Boolean).join(' · ')
}
