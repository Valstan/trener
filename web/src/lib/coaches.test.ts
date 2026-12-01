import { describe, expect, it } from 'vitest'

import { groupCoachIds } from './coaches'

// Канон «кто тренеры этой группы» (ADR-0011: одна реализация правила, читают все).
// Правило было скопировано в пять мест (fanOutQuestion, fanOutQuestionReply,
// chatRecipients, fanOutMatchComment, coach/staff/invite) — и каждая копия разбирала
// связь coaches по-своему. Здесь оно одно: id тренеров — числа, пустая/битая группа —
// пустой список.
describe('groupCoachIds — канон «тренеры группы»', () => {
  it('id тренеров приходят числами (depth:0 — числами, depth:1 — объектами)', () => {
    expect(groupCoachIds({ coaches: [3, { id: 4 }] })).toEqual([3, 4])
  })

  it('пустая/битая группа — пустой список (тренеров нет и группы нет — одно и то же)', () => {
    expect(groupCoachIds(null)).toEqual([])
    expect(groupCoachIds(undefined)).toEqual([])
    expect(groupCoachIds({})).toEqual([])
    expect(groupCoachIds({ coaches: null })).toEqual([])
  })

  it('мусорный id отбрасывается, а не превращается в 0', () => {
    expect(groupCoachIds({ coaches: [3, 'abc', null] })).toEqual([3])
  })
})
