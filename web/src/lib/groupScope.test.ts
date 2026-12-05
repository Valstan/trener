import { describe, expect, it, vi } from 'vitest'

import type { StaffScope } from '@/access/roles'

import { scopeHasGroup, staffCanManageGroup } from './groupScope'

// Граница D-029/#166: демо-владелец (roles:['owner'], demo:true) — НЕ живой владелец.
// Он скоупится своим демо-филиалом, как branch-admin; живой владелец — любая группа;
// тренер — только группы, где он в coaches.

type FindArgs = { collection: string; where: Record<string, unknown> }

const payloadWith = (groupsByQuery: (args: FindArgs) => { id: number }[]) =>
  ({
    find: vi.fn(async (args: FindArgs) => ({ docs: groupsByQuery(args) })),
  }) as never

const demoOwner = { id: 10, roles: ['owner'], branch: 4, demo: true } as never
const liveOwner = { id: 1, roles: ['owner'], branch: null, demo: false } as never
const branchAdmin = { id: 5, roles: ['admin'], branch: 1, demo: false } as never
const coach = { id: 7, roles: ['coach'], branch: null, demo: false } as never

describe('staffCanManageGroup', () => {
  it('живой владелец — любая группа, без запроса к БД', async () => {
    const payload = payloadWith(() => [])
    expect(await staffCanManageGroup(payload, liveOwner, 1)).toBe(true)
    expect((payload as { find: ReturnType<typeof vi.fn> }).find).not.toHaveBeenCalled()
  })

  it('демо-владелец — только группы СВОЕГО (демо) филиала, не живые', async () => {
    const payload = payloadWith((args) =>
      (args.where as { branch?: { equals: number } }).branch?.equals === 4 ? [{ id: 14 }, { id: 15 }] : [],
    )
    expect(await staffCanManageGroup(payload, demoOwner, 14)).toBe(true)
    expect(await staffCanManageGroup(payload, demoOwner, 1)).toBe(false) // живая группа
    expect(await staffCanManageGroup(payload, demoOwner, '15')).toBe(true) // строковый id тоже
  })

  it('branch-admin — группы своего филиала', async () => {
    const payload = payloadWith((args) =>
      (args.where as { branch?: { equals: number } }).branch?.equals === 1 ? [{ id: 1 }, { id: 2 }] : [],
    )
    expect(await staffCanManageGroup(payload, branchAdmin, 2)).toBe(true)
    expect(await staffCanManageGroup(payload, branchAdmin, 3)).toBe(false)
  })

  it('тренер — только группы, где он в coaches', async () => {
    const payload = payloadWith((args) =>
      (args.where as { coaches?: { in: number[] } }).coaches?.in?.includes(7) ? [{ id: 3 }] : [],
    )
    expect(await staffCanManageGroup(payload, coach, 3)).toBe(true)
    expect(await staffCanManageGroup(payload, coach, 1)).toBe(false)
  })
})

// Канон «группа в скоупе персонала» (ADR-0011: одно правило — одно место).
//
// Правило отвечает на вопрос «эта группа — в скоупе этого персонала?» и писалось
// в четырёх местах (access/byGroup.ts, lib/groupScope.ts, lib/coverage.ts,
// hooks/guardTopicGroup.ts) — с двумя разными формами сравнения id'ов. Канон id'ов
// проекта (lib/relId.ts) говорит: сравнение числовое, разные представления одного
// id не должны выглядеть как разные значения. Это уже было КОНТРАКТОМ
// staffCanManageGroup (см. тест выше: строковый id '15' проходит против числового
// скоупа) — а две другие копии правила считали строго и отказывали.
const scope = (groups: (string | number)[], all = false): StaffScope => ({
  all,
  groups,
  branches: [],
})

describe('scopeHasGroup', () => {
  it('владелец сети — любая группа', () => {
    expect(scopeHasGroup(scope([], true), 42)).toBe(true)
    expect(scopeHasGroup(scope([], true), '42')).toBe(true)
  })

  it('группа персонала — в скоупе, чужая — нет', () => {
    const s = scope([6, 7])
    expect(scopeHasGroup(s, 6)).toBe(true)
    expect(scopeHasGroup(s, 7)).toBe(true)
    expect(scopeHasGroup(s, 8)).toBe(false)
  })

  it('разные представления одного id — один и тот же id', () => {
    // Канон id'ов (lib/relId.ts): «6» и 6 — один id. Расхождение форм сравнения
    // было ровно здесь: строгая копия (includes) отказывала там, где
    // нормализованная (String-сравнение) разрешала.
    expect(scopeHasGroup(scope(['6']), 6)).toBe(true)
    expect(scopeHasGroup(scope([6]), '6')).toBe(true)
    expect(scopeHasGroup(scope(['6']), '7')).toBe(false)
  })

  it('группа не задана — никакая (у записи просто нет группы)', () => {
    const s = scope([6])
    expect(scopeHasGroup(s, null)).toBe(false)
    expect(scopeHasGroup(s, undefined)).toBe(false)
  })

  it('пустой скоуп — ничего', () => {
    expect(scopeHasGroup(scope([]), 6)).toBe(false)
  })

  it('ложное совпадение невозможно: разные id не совпадают', () => {
    const s = scope([6])
    expect(scopeHasGroup(s, 16)).toBe(false)
    expect(scopeHasGroup(s, 'a6')).toBe(false)
  })
})
