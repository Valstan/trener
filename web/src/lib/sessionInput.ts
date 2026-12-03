// Разбор/валидация входа фронтового composer'а расписания (/coach/session).
// Create заводит planned-тренировку (не волна); patch правит дату/место/заметку или
// отменяет — волну и diff дальше делает ядро M2 (trackSessionChange → fanOut).

import { isRealClientDate, parseIdNumber } from '@/lib/clientInput'
import { MAX_SESSION_LOCATION, MAX_SESSION_NOTE, parseClientText } from '@/lib/clientText'

// Разбор даты-времени тренировки — по канону (lib/clientInput.ts): дата должна
// СУЩЕСТВОВАТЬ. Раньше стояла проверка только «разбирается ли Date.parse», а JS
// разбирает «2026-02-30» (30 февраля) в 2 марта: тренер, поставивший тренировку
// на несуществующую дату, молча получал тренировку на другую — и пуши родителям
// уходили на неё. Теперь такой ввод — 400 «плохой ввод».
const parseDate = (v: unknown): string | null => {
  if (!isRealClientDate(v)) return null
  return new Date(v as string).toISOString()
}

// Текст из клиента — по канону (lib/clientText.ts). ГРАНИЦА одна на проект:
// раньше здесь стоял свой `parseText` с молчаливым усечением (`t.slice(0, max)`),
// и текст тренировки обрезался без спроса.
//
// Разница двух исходов важна: «пусто» для НЕОБЯЗАТЕЛЬНОГО поля — это «не задано»,
// а «длиннее границы» — ошибка ввода (400). Смешать их нельзя: иначе слишком
// длинное значение молча «очистило» бы поле.
//   undefined — «не задано», null — «длиннее границы» (ошибка), string — значение.
const optionalText = (v: unknown, max: number): string | undefined | null => {
  const parsed = parseClientText(v, max)
  if (parsed.ok) return parsed.value
  if (parsed.problem === 'too-long') return null
  return undefined
}

// Инвариант «тренировка заканчивается позже, чем начинается» — ОДНО правило на все
// пути записи: создание, пачка, частичная правка, правка через админку.
//
// ПОЧЕМУ это отдельное правило, а не проверка внутри парсеров: инвариант
// принадлежит ДАННЫМ (тренировке), а не одному способу их записи. Проверка в
// разборе входа видела пару только тогда, когда обе даты приходили в ОДНОМ
// запросе; частичная правка («передвинул конец») и правка через админку в неё
// не попадали — и тренировка оставалась с окончанием РАНЬШЕ начала, молча.
// Правило читают оба пути: разбор входа (здесь) и гейт коллекции
// (hooks/guardSessionRange.ts).
export const SESSION_RANGE_ERROR = 'Окончание тренировки должно быть позже начала'

export const sessionRangeValid = (startDate: unknown, endDate: unknown): boolean => {
  // Одно из полей не задано (окончание у тренировки необязательно) — сравнивать нечего.
  if (startDate == null || endDate == null) return true
  const start = new Date(startDate as string | number | Date).getTime()
  const end = new Date(endDate as string | number | Date).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false
  return end > start
}

export type SessionCreateInput = {
  groupId: number
  startDate: string
  endDate?: string
  location?: string
  note?: string
}

// null → 400. endDate (если задан) должен быть позже startDate.
export const parseSessionCreate = (raw: unknown): SessionCreateInput | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const groupId = parseIdNumber(r.groupId)
  const startDate = parseDate(r.startDate)
  if (groupId == null || !startDate) return null

  const endDate = r.endDate == null || r.endDate === '' ? undefined : parseDate(r.endDate)
  if (r.endDate != null && r.endDate !== '' && !endDate) return null
  if (!sessionRangeValid(startDate, endDate)) return null

  const location = optionalText(r.location, MAX_SESSION_LOCATION)
  const note = optionalText(r.note, MAX_SESSION_NOTE)
  if (location === null || note === null) return null

  return {
    groupId,
    startDate,
    endDate: endDate ?? undefined,
    location,
    note,
  }
}

export type SessionBatchInput = {
  groupId: number
  occurrences: { startDate: string; endDate?: string }[]
  location?: string
  note?: string
}

// Пачка занятий одним запросом — приходит из формы «повторять по дням недели»
// (разворот считает клиент: у сервера нет его часового пояса — см. lib/repeatSchedule).
// Валидируем КАЖДОЕ занятие теми же правилами, что одиночное: клиенту здесь не верим,
// в POST можно постучаться и мимо формы.
export const parseSessionBatch = (raw: unknown, maxOccurrences: number): SessionBatchInput | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const groupId = parseIdNumber(r.groupId)
  if (groupId == null) return null
  if (!Array.isArray(r.occurrences) || r.occurrences.length === 0) return null
  if (r.occurrences.length > maxOccurrences) return null

  const occurrences: SessionBatchInput['occurrences'] = []
  for (const item of r.occurrences) {
    if (typeof item !== 'object' || item === null) return null
    const o = item as Record<string, unknown>
    const startDate = parseDate(o.startDate)
    if (!startDate) return null
    const endDate = o.endDate == null || o.endDate === '' ? undefined : parseDate(o.endDate)
    if (o.endDate != null && o.endDate !== '' && !endDate) return null
    if (!sessionRangeValid(startDate, endDate)) return null
    occurrences.push({ startDate, endDate: endDate ?? undefined })
  }

  const location = optionalText(r.location, MAX_SESSION_LOCATION)
  const note = optionalText(r.note, MAX_SESSION_NOTE)
  if (location === null || note === null) return null

  return {
    groupId,
    occurrences,
    location,
    note,
  }
}

export type SessionPatchInput = {
  sessionId: number
  data: {
    startDate?: string
    endDate?: string | null
    location?: string | null
    note?: string | null
    status?: 'cancelled'
  }
}

// Patch частичный (C1-семантика diff-хука): поле попадает в data только если пришло.
// Пустая строка endDate/location/note = «очистить» (null). cancel:true → отмена.
export const parseSessionPatch = (raw: unknown): SessionPatchInput | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const sessionId = parseIdNumber(r.sessionId)
  if (sessionId == null) return null

  const data: SessionPatchInput['data'] = {}

  if (r.startDate !== undefined) {
    const d = parseDate(r.startDate)
    if (!d) return null
    data.startDate = d
  }
  if (r.endDate !== undefined) {
    if (r.endDate === null || r.endDate === '') data.endDate = null
    else {
      const d = parseDate(r.endDate)
      if (!d) return null
      data.endDate = d
    }
  }
  // Пара целиком в патче — проверяем здесь. Частичная правка (пришёл только ОДИН
  // конец) здесь не проверяется: вторую дату знает только сохранённый документ —
  // её проверяет гейт коллекции (hooks/guardSessionRange.ts).
  if (!sessionRangeValid(data.startDate, data.endDate)) return null

  if (r.location !== undefined) {
    const location = optionalText(r.location, MAX_SESSION_LOCATION)
    if (location === null) return null
    data.location = location ?? null
  }
  if (r.note !== undefined) {
    const note = optionalText(r.note, MAX_SESSION_NOTE)
    if (note === null) return null
    data.note = note ?? null
  }
  if (r.cancel === true) data.status = 'cancelled'

  if (Object.keys(data).length === 0) return null // пустой патч — нечего делать
  return { sessionId, data }
}
