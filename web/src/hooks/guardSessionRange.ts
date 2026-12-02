import type { CollectionBeforeChangeHook } from 'payload'

import type { TrainingSession } from '../payload-types'
import { SESSION_RANGE_ERROR, sessionRangeValid } from '../lib/sessionInput'

// Инвариант «окончание тренировки позже начала» на ВСЕХ путях записи.
//
// ПОЧЕМУ гейт в хуке коллекции, а не только в разборе входа (lib/sessionInput.ts):
// инвариант принадлежит ДАННЫМ (тренировке), а не одному способу их записи.
// Разбор входа проверял пару только там, где обе даты приходили в ОДНОМ запросе
// (создание, пачка, патч с обеими датами). Два пути оставались без проверки:
//   • ЧАСТИЧНАЯ правка («передвинул конец» / «передвинул начало») — вторую дату
//     знает только сохранённый документ;
//   • правка через админку Payload — в разбор входа вообще не заходит.
// Итог: тренировка оставалась с окончанием РАНЬШЕ начала, и ничто об этом не
// сообщало — ни тренеру, ни в журнале.
//
// Гейт в beforeChange: там доступны и правка (data), и сохранённый документ
// (originalDoc) — итоговую пару можно собрать. Проверяется ИТОГОВАЯ пара, а не
// присланная: правка одного конца сверяется с другим концом из документа.
//
// Отказ — только если правка ВВОДИТ неверный диапазон. Тренировка, созданная
// раньше (или исправленная вручную в админке) с неверным диапазоном, не
// блокируется для правок по другим полям (место, заметка, статус): иначе гейт
// запер бы её намертво, и починить её было бы нечем.
export const guardSessionRange: CollectionBeforeChangeHook<TrainingSession> = ({
  data,
  originalDoc,
  operation,
}) => {
  if (!data) return data

  if (operation === 'create') {
    if (!sessionRangeValid(data.startDate, data.endDate)) throw new Error(SESSION_RANGE_ERROR)
    return data
  }

  // Поля, которых нет в правке, берём из сохранённого документа. `undefined` в data
  // означает «поле не прислали» (частичная правка), `null` — «очистили».
  const start = data.startDate !== undefined ? data.startDate : originalDoc?.startDate
  const end = data.endDate !== undefined ? data.endDate : originalDoc?.endDate

  // Менялись ли даты в этой правке — без этого гейт блокировал бы правки по
  // другим полям у тренировок с неверным диапазоном (оставшихся от прежних
  // версий приложения).
  const startChanged = dateChanged(data.startDate, originalDoc?.startDate)
  const endChanged = dateChanged(data.endDate, originalDoc?.endDate)
  if (!startChanged && !endChanged) return data

  if (!sessionRangeValid(start, end)) throw new Error(SESSION_RANGE_ERROR)
  return data
}

// Сравнение дат по МГНОВЕНИЮ: правка может прийти как Date или ISO-строка иного
// формата, originalDoc — строка из БД. Прямое !== дало бы ложную «правку».
// `undefined` в правке — поля не было: правки не было вовсе.
const dateChanged = (next: unknown, prev: unknown): boolean => {
  if (next === undefined) return false
  const a = next == null ? null : new Date(next as string | number | Date).getTime()
  const b = prev == null ? null : new Date(prev as string | number | Date).getTime()
  return a !== b
}
