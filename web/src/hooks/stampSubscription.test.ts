import { describe, expect, it, vi } from 'vitest'

import { stampSubscription } from './stampSubscription'

// Хук «штамп записи оплаты» — граница филиала (G211-класс: access-Where на
// СОЗДАНИИ ничего не ограничивает, поэтому «чужого ребёнка не записать»
// держит хук) и денорм филиала на момент записи.
//
// Регресс на реальный дефект: чтение ребёнка, проверка границы и штамп лежали
// в одном try/catch, и catch проглатывал всё, что не было отказом «не ваш
// филиал» (отличали по ТЕКСТУ сообщения). Сбой чтения ребёнка (база упала)
// проходил как «филиал определить не удалось» — и запись всё равно создавалась:
// без штампа филиала и БЕЗ ПРОВЕРКИ ГРАНИЦЫ. Теперь сбой виден в журнале, а
// для админа филиала означает отказ: границу, которую нельзя проверить, не
// проходят вслепую.

type PayloadMock = {
  findByID: ReturnType<typeof vi.fn>
  logger: { error: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> }
}

const payloadMock = ({
  player = null,
  group = null,
  fail = false,
}: {
  player?: { id: number; group?: unknown; branch?: unknown } | null
  group?: { id: number; branch?: unknown } | null
  fail?: boolean
} = {}): PayloadMock => {
  const findByID = vi.fn(async ({ collection }: { collection: string }) => {
    if (fail) throw new Error('база упала')
    if (collection === 'players') return player
    if (collection === 'groups') return group
    return null
  })
  return { findByID, logger: { error: vi.fn(), warn: vi.fn() } }
}

const call = async ({
  data,
  user,
  payload,
}: {
  data: Record<string, unknown>
  user: Record<string, unknown>
  payload: PayloadMock
}) =>
  (await stampSubscription({
    data,
    operation: 'create',
    req: { user, payload },
  } as never)) as Record<string, unknown>

const ADMIN = { id: 2, roles: ['admin'], branch: 3 }
const OWNER = { id: 1, roles: ['owner'] }

describe('stampSubscription — граница филиала и штамп', () => {
  it('админ филиала: ребёнок своего филиала без группы — запись проходит, филиал проставлен', async () => {
    const payload = payloadMock({ player: { id: 5, group: null, branch: 3 } })
    const data: Record<string, unknown> = { player: 5, paidUntil: '2027-01-01' }

    await call({ data, user: ADMIN, payload })

    expect(data.branch).toBe(3)
    expect(data.recordedBy).toBe(2)
  })

  it('админ филиала: ребёнок ЧУЖОГО филиала — отказ', async () => {
    const payload = payloadMock({
      player: { id: 5, group: 9, branch: 4 },
      group: { id: 9, branch: 4 },
    })
    const data: Record<string, unknown> = { player: 5 }

    await expect(call({ data, user: ADMIN, payload })).rejects.toThrow(/своего филиала/)
    expect(data.branch).toBeUndefined()
  })

  it('админ филиала: СБОЙ чтения ребёнка — отказ (граница не проверяется вслепую)', async () => {
    const payload = payloadMock({ fail: true })
    const data: Record<string, unknown> = { player: 5 }

    await expect(call({ data, user: ADMIN, payload })).rejects.toThrow(/не записали/)
    // Причина — в журнале: сбой базы не выглядит как «отказ по делу».
    expect(payload.logger.error).toHaveBeenCalled()
    expect(data.branch).toBeUndefined()
  })

  it('владелец сети: сбой чтения ребёнка не мешает записи, но причина в журнале', async () => {
    const payload = payloadMock({ fail: true })
    const data: Record<string, unknown> = { player: 5 }

    await call({ data, user: OWNER, payload })

    expect(payload.logger.error).toHaveBeenCalled()
    expect(data.branch).toBeUndefined()
  })

  it('владелец сети: филиал ребёнка — по общему правилу (филиал группы)', async () => {
    const payload = payloadMock({
      player: { id: 5, group: 9, branch: 4 },
      group: { id: 9, branch: 7 },
    })
    const data: Record<string, unknown> = { player: 5 }

    await call({ data, user: OWNER, payload })

    // Филиал ЕГО группы (7), а не собственный players.branch ребёнка (4) —
    // канон lib/playerBranch.ts.
    expect(data.branch).toBe(7)
  })

  it('демо-владелец ограничен своим демо-филиалом (D-029)', async () => {
    const payload = payloadMock({
      player: { id: 5, group: 9, branch: 7 },
      group: { id: 9, branch: 7 },
    })
    const data: Record<string, unknown> = { player: 5 }
    const demoOwner = { id: 1, roles: ['owner'], demo: true, branch: 7 }

    await call({ data, user: demoOwner, payload })

    expect(data.branch).toBe(7)
  })
})

// Регресс на реальный дефект (промт КАРМАНА #1310): штампы записи оплаты были
// заполняемыми «только если пусто» (`data.recordedBy == null`,
// `data.branch == null`), и присланное клиентом значение ПОБЕЖДАЛО. У
// subscriptions write идёт через REST (access.create у админа филиала отдаёт
// Where, а на создании Where не фильтрует — G211), поэтому `POST
// /api/subscriptions` с чужим `recordedBy`/`branch` проходил: журнал оплат
// называл чужого человека, а платёж приписывался чужому филиалу (по этому полю
// read-скоуп админа филиала отдаёт запись).
describe('stampSubscription — штамп авторитетный (клиент не переписывает)', () => {
  it('присланные recordedBy и branch перетираются штампом', async () => {
    const payload = payloadMock({ player: { id: 5, group: null, branch: 3 } })
    const data: Record<string, unknown> = {
      player: 5,
      recordedBy: 999,
      branch: 999,
      paidUntil: '2027-01-01',
    }

    await call({ data, user: ADMIN, payload })

    expect(data.recordedBy).toBe(2)
    expect(data.branch).toBe(3)
  })

  it('присланный branch не проходит и когда ребёнок без группы и без своего филиала', async () => {
    const payload = payloadMock({ player: { id: 5, group: null, branch: null } })
    const data: Record<string, unknown> = { player: 5, branch: 999 }

    await call({ data, user: OWNER, payload })

    // Филиал определить нечем → денорм пуст (а не чужое значение из запроса).
    expect(data.branch).toBeNull()
  })

  it('запись без пользователя (сид) — «кто записал» пуст, а не значение из тела', async () => {
    const payload = payloadMock({ player: { id: 5, group: null, branch: 3 } })
    const data: Record<string, unknown> = { player: 5, recordedBy: 999 }

    await stampSubscription({
      data,
      operation: 'create',
      req: { user: null, payload },
    } as never)

    expect(data.recordedBy).toBeNull()
    expect(data.branch).toBe(3)
  })
})
