import { describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'

import { groupCoachIds, groupCoaches } from './coaches'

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

// Загрузка группы была продублирована в трёх фан-аутах (fanOutQuestion,
// fanOutQuestionReply, fanOutMatchComment) — каждый сам звал findByID и сам
// разбирал ответ. Теперь загрузка одна, а копии разбирать результат не могут.
describe('groupCoaches — загрузка группы и тренеров в одном месте', () => {
  const payloadWith = (findByID: () => Promise<unknown>): Payload =>
    ({ findByID: vi.fn(findByID) } as unknown as Payload)

  it('тренеры группы — числа', async () => {
    const payload = payloadWith(async () => ({ id: 3, coaches: [7, { id: 8 }] }))

    expect(await groupCoaches(payload, 3)).toEqual([7, 8])
  })

  it('служебное чтение: overrideAccess (иначе чтение групп дёрнуло бы их access)', async () => {
    const findByID = vi.fn(async () => ({ id: 3, coaches: [] }))
    const payload = payloadWith(findByID)

    await groupCoaches(payload, 3)

    expect(findByID).toHaveBeenCalledWith({
      collection: 'groups',
      id: 3,
      depth: 0,
      overrideAccess: true,
    })
  })

  it('группы нет — пустой список, без исключения (тренеров нет)', async () => {
    const payload = payloadWith(async () => {
      throw new Error('NotFound')
    })

    expect(await groupCoaches(payload, 3)).toEqual([])
  })
})
