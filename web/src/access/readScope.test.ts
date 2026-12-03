import { describe, expect, it, vi } from 'vitest'

import { collectionReadScope, ownRecordsScope } from './readScope'

// Скоуп чтения коллекций — канон (ADR-0011). Тест фиксирует ПОВЕДЕНИЕ, которое
// было в копиях (по одной в каждой коллекции), чтобы перевод на канон ничего не
// изменил и чтобы «тихую» правку правила было видно.
//
// Мок payload'а отвечает на служебные find'ы лестницы:
//   • groups по coaches:[id]     → группы тренера;
//   • groups по branch:[id]      → группы филиала;
//   • training-sessions по group → сессии этих групп;
//   • players по parent:[id]     → дети родителя;
//   • players по account:[id]    → ребёнок.
const makePayload = (
  data: {
    coachGroups?: { id: number; branch?: number }[]
    branchGroups?: { id: number; branch?: number }[]
    sessions?: { id: number }[]
    parentPlayers?: { id: number; group?: number }[]
    childPlayers?: { id: number; group?: number }[]
  } = {},
) => {
  const find = vi.fn(async (args: { collection: string; where?: Record<string, unknown> }) => {
    const where = JSON.stringify(args.where ?? {})
    if (args.collection === 'groups') {
      if (where.includes('coaches')) return { docs: data.coachGroups ?? [] }
      return { docs: data.branchGroups ?? [] }
    }
    if (args.collection === 'training-sessions') return { docs: data.sessions ?? [] }
    if (args.collection === 'players') {
      if (where.includes('account')) return { docs: data.childPlayers ?? [] }
      return { docs: data.parentPlayers ?? [] }
    }
    return { docs: [] }
  })
  return { find } as never
}

const req = (payload: unknown) => ({ payload }) as never

describe('collectionReadScope — владелец и аноним', () => {
  it('без пользователя — ничего', async () => {
    await expect(collectionReadScope(req(makePayload()), null, { relation: 'group', parentScope: 'own' })).resolves.toBe(false)
  })

  it('живой владелец сети — все записи', async () => {
    await expect(
      collectionReadScope(req(makePayload()), { id: 1, roles: ['owner'] }, { relation: 'group', parentScope: 'own' }),
    ).resolves.toBe(true)
  })

  it('демо-владелец НЕ получает «все»: он скоуплен своим демо-филиалом (D-029)', async () => {
    const payload = makePayload({ branchGroups: [{ id: 21, branch: 2 }] })
    const where = await collectionReadScope(
      req(payload),
      { id: 1, roles: ['owner'], demo: true, branch: 2 },
      { relation: 'group', parentScope: 'own' },
    )
    expect(where).toEqual({ group: { in: [21] } })
  })
})

describe('collectionReadScope — персонал', () => {
  it('админ филиала — группы своего филиала', async () => {
    const payload = makePayload({ branchGroups: [{ id: 21 }, { id: 22 }] })
    const where = await collectionReadScope(
      req(payload),
      { id: 7, roles: ['admin'], branch: 2 },
      { relation: 'group', parentScope: 'own' },
    )
    expect(where).toEqual({ group: { in: [21, 22] } })
  })

  it('админ филиала в коллекции «по тренировке» — сессии групп своего филиала', async () => {
    const payload = makePayload({ branchGroups: [{ id: 21 }], sessions: [{ id: 31 }, { id: 32 }] })
    const where = await collectionReadScope(
      req(payload),
      { id: 7, roles: ['admin'], branch: 2 },
      { relation: 'session', parentScope: 'own' },
    )
    expect(where).toEqual({ session: { in: [31, 32] } })
  })

  it('админ филиала без групп — ничего (пустой скоуп не «всё»)', async () => {
    const payload = makePayload({ branchGroups: [], sessions: [] })
    await expect(
      collectionReadScope(req(payload), { id: 7, roles: ['admin'], branch: 2 }, { relation: 'group', parentScope: 'own' }),
    ).resolves.toBe(false)
  })

  it('тренер — свои группы', async () => {
    const payload = makePayload({ coachGroups: [{ id: 9 }] })
    const where = await collectionReadScope(
      req(payload),
      { id: 3, roles: ['coach'] },
      { relation: 'group', parentScope: 'own' },
    )
    expect(where).toEqual({ group: { in: [9] } })
  })

  it('тренер без групп — ничего', async () => {
    const payload = makePayload({ coachGroups: [] })
    await expect(
      collectionReadScope(req(payload), { id: 3, roles: ['coach'] }, { relation: 'group', parentScope: 'own' }),
    ).resolves.toBe(false)
  })

  it('админ проверяется ПЕРЕД тренером (у пользователя с обеими ролями побеждает филиал)', async () => {
    const payload = makePayload({ coachGroups: [{ id: 9 }], branchGroups: [{ id: 21 }] })
    const where = await collectionReadScope(
      req(payload),
      { id: 7, roles: ['admin', 'coach'], branch: 2 },
      { relation: 'group', parentScope: 'own' },
    )
    expect(where).toEqual({ group: { in: [21] } })
  })
})

describe('collectionReadScope — родитель', () => {
  it('«свои записи» — запись помечена адресатом', async () => {
    const where = await collectionReadScope(
      req(makePayload()),
      { id: 5, roles: ['parent'] },
      { relation: 'session', parentScope: 'own' },
    )
    expect(where).toEqual({ parent: { equals: 5 } })
  })

  it('«группы своих детей» — родитель видит то, что относится к его детям', async () => {
    const payload = makePayload({ parentPlayers: [{ id: 4, group: 7 }] })
    const where = await collectionReadScope(
      req(payload),
      { id: 5, roles: ['parent'] },
      { relation: 'group', parentScope: 'childGroups' },
    )
    expect(where).toEqual({ group: { in: [7] } })
  })

  it('«группы своих детей» — без детей ничего', async () => {
    const payload = makePayload({ parentPlayers: [] })
    await expect(
      collectionReadScope(req(payload), { id: 5, roles: ['parent'] }, { relation: 'group', parentScope: 'childGroups' }),
    ).resolves.toBe(false)
  })
})

describe('collectionReadScope — ребёнок', () => {
  it('ребёнок видит свою группу, если коллекция это допускает', async () => {
    const payload = makePayload({ childPlayers: [{ id: 1, group: 7 }] })
    const where = await collectionReadScope(
      req(payload),
      { id: 2, roles: ['child'] },
      { relation: 'group', parentScope: 'own', childScope: true },
    )
    expect(where).toEqual({ group: { in: [7] } })
  })

  it('без childScope ребёнок не входит (уведомления/вопросы — не его)', async () => {
    const payload = makePayload({ childPlayers: [{ id: 1, group: 7 }] })
    await expect(
      collectionReadScope(req(payload), { id: 2, roles: ['child'] }, { relation: 'group', parentScope: 'own' }),
    ).resolves.toBe(false)
  })
})

describe('collectionReadScope — заявитель без содержательной роли', () => {
  it('applicant/pending не читает ничего (терминал есть у всех read-гейтов)', async () => {
    const payload = makePayload({ coachGroups: [{ id: 9 }], branchGroups: [{ id: 21 }] })
    await expect(
      collectionReadScope(req(payload), { id: 8, roles: ['applicant'] }, { relation: 'group', parentScope: 'own' }),
    ).resolves.toBe(false)
  })
})

// Скоуп ПЕРСОНАЛЬНЫХ записей — второй канон того же семейства (ADR-0011).
// Правило: владелец — всё, родитель — свои записи по полю связи, остальные —
// ничего. Копии стояли в трёх коллекциях (Consents, ChildRegistrations,
// LegalSignatures); в Consents копия была БЕЗ терминала — не-родителю
// отдавался фильтр «consents.parent = мой id» вместо запрета.
describe('ownRecordsScope — персональные записи', () => {
  it('без пользователя — ничего', () => {
    expect(ownRecordsScope(null, 'parent')).toBe(false)
    expect(ownRecordsScope(undefined, 'parent')).toBe(false)
  })

  it('живой владелец сети — все записи', () => {
    expect(ownRecordsScope({ id: 1, roles: ['owner'] }, 'parent')).toBe(true)
  })

  it('демо-владелец — НЕ «все»: он не полный владелец (D-029)', () => {
    // Демо-владелец формально имеет roles: ['owner'], но полным владельцем не
    // является — иначе витринный тур получил бы все согласия сети.
    expect(ownRecordsScope({ id: 1, roles: ['owner'], demo: true }, 'parent')).toBe(false)
  })

  it('родитель — свои записи по полю связи', () => {
    expect(ownRecordsScope({ id: 7, roles: ['parent'] }, 'parent')).toEqual({ parent: { equals: 7 } })
    expect(ownRecordsScope({ id: 7, roles: ['parent'] }, 'proposedParent')).toEqual({
      proposedParent: { equals: 7 },
    })
    expect(ownRecordsScope({ id: 7, roles: ['parent'] }, 'signer')).toEqual({ signer: { equals: 7 } })
  })

  it('родитель с несколькими ролями — всё ещё родитель (свои записи)', () => {
    // Тренер, у которого есть и роль родителя: свои согласия он видит.
    expect(ownRecordsScope({ id: 7, roles: ['coach', 'parent'] }, 'parent')).toEqual({
      parent: { equals: 7 },
    })
  })

  it('терминал: роль не подошла — ничего (а НЕ фильтр)', () => {
    // Это и есть суть правки: тренеру/ребёнку/заявителю/админу филиала — false.
    expect(ownRecordsScope({ id: 3, roles: ['coach'] }, 'parent')).toBe(false)
    expect(ownRecordsScope({ id: 4, roles: ['child'] }, 'parent')).toBe(false)
    expect(ownRecordsScope({ id: 5, roles: ['applicant'] }, 'parent')).toBe(false)
    expect(ownRecordsScope({ id: 6, roles: ['admin'], branch: 2 }, 'parent')).toBe(false)
  })
})
