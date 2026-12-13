// Espelha STAGES e QUALIFICATIONS de backend/app/modules/cadastros.py.
export const stageLabels: Record<string, string> = {
  novo: 'Novo',
  andamento: 'Em andamento',
  suspenso: 'Suspenso',
  finalizado: 'Finalizado',
}

export const qualificationLabels: Record<string, string> = {
  bom_pagador: 'Bom pagador',
  negociador: 'Negociador',
  sem_capacidade: 'Sem capacidade de pagamento',
  contestador: 'Contesta a dívida',
  nao_localizado: 'Não localizado',
}

export const DO_NOT_CALL = 'não ligar'
export const tagSuggestions = [DO_NOT_CALL, 'advogado', 'falecido', 'whatsapp preferido', 'judicial']

/** Clientes que a fila não deve oferecer ao operador. */
export const outOfQueue = (customer: Record<string, unknown>) =>
  customer.stage === 'suspenso' ||
  customer.stage === 'finalizado' ||
  (Array.isArray(customer.tags) && customer.tags.includes(DO_NOT_CALL))
