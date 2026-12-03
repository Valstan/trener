// Разбор входа комнат чатов (M9): создание темы и отправка сообщения.
// Отдельным модулем — чтобы правила («тема не пустая», «сообщение режется по лимиту»)
// проверялись юнит-тестами, а не только руками через форму.

import { parseIdNumber } from '@/lib/clientInput'
import { MAX_CHAT_MESSAGE_BODY, MAX_CHAT_TOPIC_TITLE, parseClientText } from '@/lib/clientText'

// Схлопываем пробелы по краям и подряд идущие переводы строк: без этого «сообщение»
// из одних переносов проходит как непустое и ломает список тем пустой строкой.
//
// Границу длины проверяет канон (lib/clientText.ts). Раньше здесь стояло своё
// `t.slice(0, max)`: текст МОЛЧА обрезался по лимиту — отправитель видел
// «отправлено», а получатель — сообщение без хвоста.
const parseText = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null
  const normalized = v.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n')
  const parsed = parseClientText(normalized, max)
  return parsed.ok ? parsed.value : null
}

export type TopicCreateInput = { scope: 'group' | 'branch' | 'school'; groupId: number | null; branchId: number | null; title: string; room: 'adults' | 'children' }

export const parseTopicCreate = (raw: unknown): TopicCreateInput | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const scope = r.scope === 'branch' || r.scope === 'school' ? r.scope : 'group'
  const groupId = parseIdNumber(r.groupId)
  const branchId = parseIdNumber(r.branchId)
  const title = parseText(r.title, MAX_CHAT_TOPIC_TITLE)
  if (title == null || (scope === 'group' && groupId == null) || (scope === 'branch' && branchId == null)) return null
  const room = r.room === 'children' ? 'children' : 'adults'
  if (scope !== 'group' && room === 'children') return null
  return { scope, groupId: scope === 'group' ? groupId : null, branchId: scope === 'branch' ? branchId : null, title, room }
}

export type MessageCreateInput = { topicId: number; body: string }

export const parseMessageCreate = (raw: unknown): MessageCreateInput | null => {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const topicId = parseIdNumber(r.topicId)
  const body = parseText(r.body, MAX_CHAT_MESSAGE_BODY)
  if (topicId == null || body == null) return null
  return { topicId, body }
}
