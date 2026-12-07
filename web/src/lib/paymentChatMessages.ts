import type { Payload, TypedUser } from 'payload'

import type { PaymentMessage } from '@/payload-types'

import { relId } from './relId'

// КАНОН «прочитать сообщения платёжных диалогов и разложить их по ветке»
// (ADR-0011: одно правило — одно место).
//
// Правило: сообщения платёжных диалогов родителя читаются ОДНИМ запросом
// (`thread: { in: [...] }`), а экран разбирает их по ветке у себя.
//
// Что было. Экран «Связь с бухгалтерией» (app/(frontend)/parent/payment-chat)
// обходил филиалы родителя и ВНУТРИ каждой ветки делал свой запрос:
// `branches.docs.map(async (branch) => … await payload.find({ collection:
// 'payment-messages', where: { thread: { equals: thread.id } } }) …)`.
// То есть на каждый заход на страницу — по одному запросу НА ФИЛИАЛ (N+1), хотя
// филиалов у родителя обычно один-два. Плюс промиссы отдавались как ДЕТИ
// массива (`.map(async …)` → массив промиссов в JSX): React 19 их отрисовать
// может, но это неидиоматичная форма — отдельная задача и поток на каждый
// элемент, которым страница не управляет.
//
// Поведение прежнее: те же сообщения, в том же порядке (по времени), с тем же
// потолком на ветку. Изменилось только ЧТЕНИЕ: один запрос вместо запроса на
// каждый филиал.
//
// Потолок на ветку — 1000 сообщений (как был limit на запрос к одной ветке).
// Общий потолок запроса = потолок на ветку × число веток: столько же строк,
// сколько прежний код мог прочитать.
//
// Чтение идёт с access-скоупом родителя (`user`, `overrideAccess: false`) — как
// было: чужие диалоги родитель не видит.

/** Потолок сообщений на один платёжный диалог (как был limit на запрос к ветке). */
export const PAYMENT_MESSAGES_PER_THREAD = 1000

export type PaymentMessagesByThread = Map<number, PaymentMessage[]>

/**
 * Сообщения платёжных диалогов по веткам — одним запросом.
 *
 * @param threadId id диалогов (веток), сообщения которых нужны
 * @returns сообщения по id диалога; ветки без сообщений в карте нет
 */
export const paymentMessagesByThread = async (
  payload: Payload,
  threadIds: readonly number[],
  {
    user,
    limitPerThread = PAYMENT_MESSAGES_PER_THREAD,
  }: { user: TypedUser; limitPerThread?: number },
): Promise<PaymentMessagesByThread> => {
  const byThread: PaymentMessagesByThread = new Map()
  const ids = [...new Set(threadIds)].filter((id) => Number.isSafeInteger(id) && id > 0)
  if (!ids.length) return byThread

  const messages = await payload.find({
    collection: 'payment-messages',
    where: { thread: { in: ids } },
    sort: 'createdAt',
    depth: 0,
    // Общий потолок = потолок на ветку × число веток: столько же сообщений,
    // сколько прежний код мог показать (по одному запросу на ветку).
    limit: limitPerThread * ids.length,
    user,
    overrideAccess: false,
  })

  for (const message of messages.docs) {
    // Связь диалога приходит id'ом (depth: 0), но разбор — по канону (lib/relId.ts).
    const threadId = relId(message.thread)
    if (threadId == null) continue
    const list = byThread.get(threadId) ?? []
    list.push(message)
    byThread.set(threadId, list)
  }

  // Потолок на ветку — как было (limit на запрос к одной ветке).
  for (const [threadId, list] of byThread) {
    if (list.length > limitPerThread) byThread.set(threadId, list.slice(0, limitPerThread))
  }

  return byThread
}
