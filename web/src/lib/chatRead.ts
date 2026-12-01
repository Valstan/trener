import type { Payload } from 'payload'

import { relId } from './relId'

// Отметка «прочитал тему до момента» (M9). Один upsert на пару (участник × тема).
//
// Зовут двое: /chat/read (открыл тему) и /chat/message (написал сам). Второе не
// косметика: без него автор видит собственную реплику как непрочитанное — его же
// сообщение двигает topic.lastMessageAt. Один раз увидев такое, индикатору
// перестают верить, а вместе с ним и всему списку.
//
// Служебная запись: у пользователя нет права create на chat-reads (иначе он мог бы
// подделать отметку за другого), поэтому пишем overrideAccess.
//
// ⚠️ ГОНКА (исправлено). Upsert сделан по схеме «найди-и-создай», а уникального
// индекса на пару (участник × тема) в БД нет — в отличие от devices.endpoint,
// где unique есть. Две одновременные отметки (открытие темы /chat/read и своя
// реплика /chat/message — или две вкладки с одной темой) обе не находят запись
// и обе создают свою. Дальше строки пары расходились: обновлялась только ПЕРВАЯ
// найденная, а вторая хранила старый момент, и список тем («новое») считал по
// «последней строке массива» — индикатор залипал навсегда, хотя пользователь
// всё прочитал. Теперь обе стороны устойчивы к дублю:
//   • запись — все строки пары получают ОДИН момент (обновляем их все);
//   • чтение — момент темы = МАКСИМУМ по её строкам (readMomentsByTopic),
//     поэтому дубль не может испортить индикатор даже до следующей отметки.

export const markTopicRead = async (payload: Payload, userId: number, topicId: number): Promise<void> => {
  const now = new Date().toISOString()
  const existing = await payload.find({
    collection: 'chat-reads',
    where: { and: [{ user: { equals: userId } }, { topic: { equals: topicId } }] },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })

  if (existing.docs.length) {
    // Строк может быть больше одной (гонка выше) — момент у пары должен быть
    // один, поэтому двигаем ВСЕ строки пары, а не только первую найденную.
    for (const doc of existing.docs) {
      await payload.update({
        collection: 'chat-reads',
        id: doc.id,
        data: { lastReadAt: now },
        overrideAccess: true,
      })
    }
    return
  }

  await payload.create({
    collection: 'chat-reads',
    data: { user: userId, topic: topicId, lastReadAt: now },
    overrideAccess: true,
  })
}

// Строка отметки прочтения в том виде, как её отдаёт find (depth:0 — связи числа).
export type ChatReadDoc = { topic?: unknown; lastReadAt?: string | null }

// Момент прочтения по теме — МАКСИМУМ по строкам пары (участник × тема).
//
// Почему максимум, а не «последняя строка»: пара может состоять из нескольких
// строк (гонка записи выше), и «последняя в массиве» — не обязательно самая
// свежая: порядок выборки не задан, а устаревшая строка могла бы выключить
// индикатор «новое» навсегда. Максимум отражает смысл: «прочитал до момента X».
export const readMomentsByTopic = (reads: ChatReadDoc[]): Map<number, number> => {
  const byTopic = new Map<number, number>()
  for (const r of reads) {
    const topicId = relId(r.topic)
    if (topicId == null) continue
    const at = r.lastReadAt ? Date.parse(r.lastReadAt) : 0
    if (!Number.isFinite(at)) continue
    const prev = byTopic.get(topicId) ?? 0
    if (at > prev) byTopic.set(topicId, at)
  }
  return byTopic
}
