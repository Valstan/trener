import type { Payload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import { chatRecipients } from './chatRecipients'

// Адресаты пуша о сообщении в комнате (lib/chatRecipients.ts).
//
// Проверяем ИНВАРИАНТ: адресат пуша о теме ⊆ тот, кто может эту тему открыть.
//
// По лестнице скоупов персонала (access/roles.ts, staffScope) филиал ТРЕНЕРА — это
// филиалы ЕГО ГРУПП (branchIdsForGroups), а users.branch канон для тренера не читает
// вовсе (adminBranchId требует isAdmin). Раньше адресаты филиальной темы считались
// своим запросом «users.branch = филиал И роль admin/coach» — тренер с users.branch
// = X, у которого нет групп в X, попадал в пуш о теме X, хотя открыть её не мог
// (у него branches = [], и read-скоуп чата её не отдавал).
//
// Тренер филиала адресатом ОСТАЁТСЯ — по своим группам (groupCoachIds).

type Group = { id: number; coaches?: unknown; branch?: number }
type User = { id: number; roles?: string[]; branch?: number }
type Player = { id: number; name?: string; group?: number; parent?: number; account?: number }

type Tables = {
  groups: Group[]
  users: User[]
  players: Player[]
}

/** Условие запроса в том виде, в каком его читает мок. */
type Clause = { branch?: { equals?: number }; roles?: { in?: string[] } }
type Where = {
  and?: Clause[]
  branch?: { equals?: number }
  id?: { in?: number[] }
  group?: { in?: number[] }
}
type FindArgs = { collection?: string; where?: Where }

/** Мок payload: служебные find'ы по таблицам фикстур. */
const payloadWith = (tables: Tables) => {
  const find = vi.fn(async (args: FindArgs) => {
    const where = args.where ?? {}
    if (args.collection === 'groups') {
      if (where.branch?.equals != null) {
        return { docs: tables.groups.filter((g) => g.branch === where.branch!.equals) }
      }
      if (Array.isArray(where.id?.in)) {
        return { docs: tables.groups.filter((g) => where.id!.in!.includes(g.id)) }
      }
      return { docs: tables.groups }
    }
    if (args.collection === 'users') {
      // Запрос персонала филиала: and[0] — условие по филиалу, плюс roles-фильтр.
      // Мок применяет фильтры, как это делает БД: иначе проверка «в адресатах нет
      // тренера без групп» проверяла бы мок, а не код.
      const clauses = Array.isArray(where.and) ? where.and : []
      const branchId = clauses.find((c) => c.branch?.equals != null)?.branch?.equals
      if (branchId != null) {
        const roles = clauses.find((c) => Array.isArray(c.roles?.in))?.roles?.in
        return {
          docs: tables.users.filter(
            (u) =>
              u.branch === branchId &&
              (!roles || roles.some((r) => (u.roles ?? []).includes(r))),
          ),
        }
      }
      return { docs: tables.users }
    }
    if (args.collection === 'players') {
      if (Array.isArray(where.group?.in)) {
        return { docs: tables.players.filter((p) => where.group!.in!.includes(p.group!)) }
      }
      return { docs: tables.players }
    }
    return { docs: [] }
  })

  const findByID = vi.fn(async (args: { collection?: string; id?: number }) => {
    if (args.collection === 'groups') {
      return tables.groups.find((g) => g.id === args.id) ?? null
    }
    return null
  })

  const payload = {
    find,
    findByID,
    logger: { error: vi.fn() },
  } as unknown as Payload

  return { payload, find }
}

describe('chatRecipients — адресаты филиальной темы', () => {
  // Фикстура: филиал 10, группа 100 в нём (тренер 7), админ филиала 5,
  // ребёнок 200 (родитель 300). Тренер 9 — users.branch = 10, но групп в
  // филиале у него НЕТ (по лестнице он не видит тем филиала 10).
  const tables: Tables = {
    groups: [{ id: 100, coaches: [7], branch: 10 }],
    users: [
      { id: 5, roles: ['admin'], branch: 10 },
      { id: 9, roles: ['coach'], branch: 10 },
    ],
    players: [{ id: 200, name: 'Дима', group: 100, parent: 300 }],
  }

  it('адресаты: админ филиала, тренер его группы, родители его детей', async () => {
    const { payload } = payloadWith(tables)

    const recipients = await chatRecipients(payload, { scope: 'branch', branch: 10 })

    expect(recipients.sort((a, b) => a - b)).toEqual([5, 7, 300])
  })

  it('тренер с users.branch = X, но без групп в X, — НЕ адресат', async () => {
    // Он не может открыть филиальную тему X (по лестнице у него branches = []),
    // значит и пуш о ней получать не должен.
    const { payload } = payloadWith(tables)

    const recipients = await chatRecipients(payload, { scope: 'branch', branch: 10 })

    expect(recipients).not.toContain(9)
  })

  it('тренер филиала остаётся адресатом — по своим группам, а не по users.branch', async () => {
    const { payload } = payloadWith(tables)

    const recipients = await chatRecipients(payload, { scope: 'branch', branch: 10 })

    // Тренер 7 ведёт группу 100 в филиале 10 — он адресат.
    expect(recipients).toContain(7)
  })

  it('роль тренера не выбирается по users.branch (запрос персонала филиала — только админы)', async () => {
    const { payload, find } = payloadWith(tables)

    await chatRecipients(payload, { scope: 'branch', branch: 10 })

    const staffQuery = find.mock.calls
      .map((call) => call[0] as FindArgs)
      .find((args) => args.collection === 'users' && args.where?.and)
    expect(staffQuery).toBeDefined()
    expect(JSON.stringify(staffQuery?.where)).not.toContain('coach')
  })
})

describe('chatRecipients — прочие охваты (поведение прежнее)', () => {
  const tables: Tables = {
    groups: [{ id: 100, coaches: [7], branch: 10 }],
    users: [{ id: 5, roles: ['admin'], branch: 10 }],
    players: [{ id: 200, name: 'Дима', group: 100, parent: 300 }],
  }

  it('групповая тема: тренеры группы и родители её детей', async () => {
    const { payload } = payloadWith(tables)

    const recipients = await chatRecipients(payload, { scope: 'group', group: 100 })

    expect(recipients.sort((a, b) => a - b)).toEqual([7, 300])
  })

  it('детская комната: аккаунты детей и тренеры (модерация)', async () => {
    const kids: Tables = {
      groups: [{ id: 100, coaches: [7], branch: 10 }],
      users: [],
      players: [{ id: 200, name: 'Дима', group: 100, account: 800 }],
    }
    const { payload } = payloadWith(kids)

    const recipients = await chatRecipients(payload, {
      scope: 'group',
      room: 'children',
      group: 100,
    })

    expect(recipients.sort((a, b) => a - b)).toEqual([7, 800])
  })
})
