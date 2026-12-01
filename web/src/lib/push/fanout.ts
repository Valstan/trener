import type { Payload } from 'payload'

import type { PushMessage } from './message'
import { sendPushToUser, type PushOutcome } from './send'

// КАНОН «разослать пуш адресатам» (ADR-0011: одна реализация правила, читают все).
//
// Правило «позвать каждого и НЕ уронить вызывающего» было скопировано в двенадцать
// мест — по одному на каждый фан-аут и маршрут, который звонит родителям:
//   hooks/fanOutAnnouncement, fanOutChatMessage, fanOutQuestion, fanOutQuestionReply,
//   fanOutPaymentMessage, fanOutMatchComment, fanOutMatchChange, fanOutScheduleChange,
//   fanOutRegistration, app/(frontend)/coach/session/route.ts,
//   app/(frontend)/onboarding/role/select/route.ts,
//   app/(frontend)/account/consent-withdraw/route.ts,
//   app/(frontend)/cron/rsvp-reminders/route.ts.
// Копии разошлись, и это стоило реальной потери диагностики: ЧЕТЫРЕ места глотали
// ошибку пуша молча (`.catch(() => {})` — fanOutRegistration, coach/session,
// onboarding/role/select, consent-withdraw): сбой отправки не попадал ни в один
// лог, и по журналу нельзя было понять, дошло ли уведомление. Остальные восемь
// логировали — но по-разному (у кого поле `parentId`, у кого `coachId`, у кого
// `userId`), и правило «ошибка пуша не роняет вызывающего» пришлось помнить в
// каждом файле заново.
//
// Здесь правило одно: отправка идёт через sendPushToUser, ошибка ЛОГИРУЕТСЯ и не
// выходит наружу (best-effort, R5: пуш — ускоритель, корректность держат in-app
// очередь и coverage). Счётчик «сколько отправок не упало» тоже здесь.
//
// Гейт против возврата копии — lib/push/fanout.gates.test.ts: сырой вызов
// sendPushToUser( допустим только здесь.

/** Что делать с ошибкой отправки. */
type PushErrorPolicy =
  // Ошибка пуша не роняет вызывающего: логируем и идём дальше (R5, поведение
  // фан-аутов и маршрутов).
  | 'best-effort'
  // Ошибка пуша пробрасывается вызывающему (поведение cron-напоминаний: прогон
  // падает, отметка «напоминание отправлено» не ставится, systemd повторит).
  | 'strict'

export type PushFanoutOptions = {
  /** Контекст лога (id сущности, id группы и т.п.) — добавляется к ошибке. */
  context?: Record<string, unknown>
  /** Текст ошибки в лог — у каждого места свой (в нём — смысл места). */
  errorText: string
  /** Политика ошибки; по умолчанию — best-effort. */
  onError?: PushErrorPolicy
}

/**
 * Один адресат. Возвращает итог отправки ('ok' | 'failed' | 'skipped') либо null,
 * если отправка упала (best-effort) — вызывающий сам решает, что значит null.
 * 'skipped' — не ошибка: устройств нет, согласия нет, адресат демо.
 */
export const pushToUser = async (
  payload: Payload,
  userId: number,
  message: PushMessage,
  { context = {}, errorText, onError = 'best-effort' }: PushFanoutOptions,
): Promise<PushOutcome | null> => {
  try {
    return await sendPushToUser(payload, userId, message)
  } catch (pushErr) {
    payload.logger.error({ ...context, pushErr, userId }, errorText)
    if (onError === 'strict') throw pushErr
    return null
  }
}

/**
 * Рассылка многим. `pushed` — сколько отправок НЕ упало (как было в копиях:
 * считались успешные ВЫЗОВЫ, а не доставленные пуши — 'skipped' тоже в счёт).
 * `total` — сколько адресатов было.
 */
export const pushToUsers = async (
  payload: Payload,
  userIds: Iterable<number>,
  message: PushMessage,
  options: PushFanoutOptions,
): Promise<{ pushed: number; total: number }> => {
  let pushed = 0
  let total = 0
  for (const userId of userIds) {
    total++
    const outcome = await pushToUser(payload, userId, message, options)
    if (outcome != null) pushed++
  }
  return { pushed, total }
}
