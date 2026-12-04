// RSVP «придёт ли ребёнок» по (session × player). Чистые хелперы (юнит-тест).
//
// Правило «родитель ответил про участие ребёнка» живёт в этом файле целиком:
// серверная часть (чистые хелперы ниже) и клиентская — submitRsvp.
//
// КАНОН «отправка ответа RSVP» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО: ответ родителя — это ЗАПИСЬ, а не фоновая отметка. Сервер может
// отказать (400 — тренировка не из группы ребёнка, 403 — ребёнок не этот,
// 404 — тренировки нет, 401 — нет сессии/согласия, 500 — гонка двух
// параллельных тапов: маршрут прямо документирует «проигравший create словит
// violation → 500, родитель ретраит → попадёт в update-ветку»). Если клиент
// ответ сервера НЕ смотрит, родитель видит «Придём» там, где записи нет.
//
// Последствие (не косметическое): родитель считает, что ответил, и не
// повторяет — а у тренера на coverage-экране ребёнок остаётся «не ответил».
// Ответ теряется молча и навсегда.
//
// Раньше правило было скопировано в двух экранах, и копии разошлись:
//   • app/(frontend)/parent/schedule/RsvpButtons.tsx — ответ СМОТРИТ:
//     `if (!res.ok) throw` → откат оптимистичного состояния и просьба повторить;
//   • app/(frontend)/parent/ParentInbox.tsx — ответ НЕ смотрит: `await fetch(...)`
//     без проверки кода ответа, ошибка сети глотается catch'ем. Родитель видел
//     «Придём» даже после 400/500.
//
// Теперь отправка одна (submitRsvp ниже), и оба экрана смотрят ответ.

export const rsvpKey = (sessionId: number, playerId: number): string => `${sessionId}:${playerId}`

export type PlayerSlot = { sessionId: number; playerId: number; parentId: number | null }

// Кого напоминать (cron): родители детей в предстоящих сессиях, по которым НЕТ RSVP
// за этого ребёнка. H3: только RSVP-нереспонденты (НЕ ack-эскалация — она вне M2,
// её закрывает coverage-экран тренера). Ребёнок без родителя — пропуск (некому слать).
// Дедуп по родителю: один родитель — одно напоминание за прогон.
export const selectReminderParents = (slots: PlayerSlot[], respondedKeys: Set<string>): number[] => {
  const parents = new Set<number>()
  for (const { sessionId, playerId, parentId } of slots) {
    if (parentId == null) continue
    if (respondedKeys.has(rsvpKey(sessionId, playerId))) continue
    parents.add(parentId)
  }
  return [...parents]
}

// Нужно ли сессии cron-напоминание: впереди, в окне 48 ч, не отменена и ещё не
// напоминали. Отметка — одна на сессию (дедуп: ежедневный таймер × окно 48 ч иначе
// шлёт один и тот же пуш дважды). Чистый предикат — фильтр в route дублирует его
// where-клаузой, но границы проверяются здесь, юнит-тестами.
export const REMINDER_WINDOW_MS = 48 * 60 * 60 * 1000

export type ReminderSession = {
  startDate: string
  status?: string | null
  rsvpReminderSentAt?: string | null
}

export const sessionNeedsReminder = (s: ReminderSession, nowMs: number): boolean => {
  if (s.status === 'cancelled') return false
  if (s.rsvpReminderSentAt) return false
  const start = Date.parse(s.startDate)
  if (!Number.isFinite(start)) return false
  return start > nowMs && start - nowMs <= REMINDER_WINDOW_MS
}

export type RsvpSummary = { going: number; notGoing: number; noResponse: number; total: number }

// Сводка RSVP по сессии: total = детей в группе; going/notGoing — по ответам;
// noResponse — остаток. Для coverage-экрана тренера.
export const summarizeRsvp = (totalPlayers: number, responses: ('going' | 'not_going')[]): RsvpSummary => {
  const going = responses.filter((r) => r === 'going').length
  const notGoing = responses.filter((r) => r === 'not_going').length
  return { going, notGoing, noResponse: Math.max(0, totalPlayers - going - notGoing), total: totalPlayers }
}

// ── Отправка ответа родителя (клиентская часть правила) ─────────────────────

export type RsvpResponse = 'going' | 'not_going'

/**
 * Отправить ответ родителя «придём / не придём» и сказать, принял ли сервер.
 *
 * Модуль безопасен для клиента ('use client'): сетевых зависимостей и
 * серверных импортов в нём нет.
 *
 * @returns true — сервер принял ответ (2xx) и записал его;
 *          false — отказ: сеть отвалилась или сервер ответил не-2xx.
 *          Вызывающий обязан откатить оптимистичное состояние и показать
 *          родителю ошибку — иначе UI будет врать, что ответ сохранён.
 */
export const submitRsvp = async (
  sessionId: number,
  playerId: number,
  response: RsvpResponse,
): Promise<boolean> => {
  try {
    const res = await fetch('/parent/rsvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, playerId, response }),
    })
    // Ответ маршрута: 2xx ⇔ «запись сделана» (он отдаёт { ok: true }), любой
    // другой код — отказ (400/401/403/404/500). Тело не разбираем: у маршрута
    // один ответ на успех, и лишний разбор только добавил бы точку отказа.
    return res.ok
  } catch {
    // Сеть/исключение — такой же отказ: ответ не записан.
    return false
  }
}
