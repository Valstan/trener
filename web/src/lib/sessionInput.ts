// Разбор/валидация входа фронтового composer'а расписания (/coach/session).
// Create заводит planned-тренировку (не волна); patch правит дату/место/заметку или
// отменяет — волну и diff дальше делает ядро M2 (trackSessionChange → fanOut).

const MAX_LOCATION = 200
const MAX_NOTE = 500

const parseDate = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v || Number.isNaN(Date.parse(v))) return null
  return new Date(v).toISOString()
}

const parseText = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined
  const t = v.trim()
  return t ? t.slice(0, max) : undefined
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
  const groupId = r.groupId
  const startDate = parseDate(r.startDate)
  if (typeof groupId !== 'number' || !Number.isInteger(groupId) || !startDate) return null

  const endDate = r.endDate == null || r.endDate === '' ? undefined : parseDate(r.endDate)
  if (r.endDate != null && r.endDate !== '' && !endDate) return null
  if (!sessionRangeValid(startDate, endDate)) return null

  return {
    groupId,
    startDate,
    endDate: endDate ?? undefined,
    location: parseText(r.location, MAX_LOCATION),
    note: parseText(r.note, MAX_NOTE),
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
  const groupId = r.groupId
  if (typeof groupId !== 'number' || !Number.isInteger(groupId)) return null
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

  return {
    groupId,
    occurrences,
    location: parseText(r.location, MAX_LOCATION),
    note: parseText(r.note, MAX_NOTE),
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
  if (typeof r.sessionId !== 'number' || !Number.isInteger(r.sessionId)) return null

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

  if (r.location !== undefined) data.location = parseText(r.location, MAX_LOCATION) ?? null
  if (r.note !== undefined) data.note = parseText(r.note, MAX_NOTE) ?? null
  if (r.cancel === true) data.status = 'cancelled'

  if (Object.keys(data).length === 0) return null // пустой патч — нечего делать
  return { sessionId: r.sessionId, data }
}
