import { describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'

import { playerBranchId, resolvePlayerBranch } from './playerBranch'

// КАНОН «филиал ребёнка» (ADR-0011): правило было написано в четырёх местах
// (филиал записи оплаты, филиал аккаунта родителя, филиал приглашения, экран оплат
// ребёнка) плюс чистая часть в lib/paymentBranch.ts — пять копий одного правила.
// Теперь правило одно здесь, и читают его все потребители.
//
// Откат при сбое (сохранён из всех копий): не нашли группу → берём собственный
// филиал ребёнка. Отсутствие группы не должно оставлять филиал неизвестным там,
// где он у ребёнка есть.

describe('playerBranchId — чистая часть правила', () => {
  it('филиал группы приоритетнее собственного филиала ребёнка', () => {
    expect(playerBranchId({ group: { id: 5, branch: 3 }, branch: 9 })).toBe(3)
  })

  it('у группы нет филиала — берётся собственный филиал ребёнка', () => {
    expect(playerBranchId({ group: { id: 5, branch: null }, branch: 9 })).toBe(9)
  })

  it('у ребёнка нет группы — берётся собственный филиал', () => {
    expect(playerBranchId({ group: null, branch: 9 })).toBe(9)
  })

  it('филиала нет нигде — null (диалог не положен)', () => {
    expect(playerBranchId({ group: null, branch: null })).toBeNull()
  })

  it('связь приходит числом (depth:0) — филиал ребёнка', () => {
    expect(playerBranchId({ group: 5, branch: 9 })).toBe(9)
  })
})

// Мок загрузки группы: findByID отдаёт группу или падает (сбой чтения).
// Logger нужен, потому что чтение идёт через канон (lib/dbRead.ts): сбой базы —
// это null (откат на собственный филиал ребёнка) + причина в журнале.
const payloadWith = (group: { id: number; branch?: unknown } | null | 'error') =>
  ({
    findByID: vi.fn(async () => {
      if (group === 'error') throw new Error('группа не прочиталась')
      return group
    }),
    logger: { error: vi.fn() },
  }) as unknown as Payload

describe('resolvePlayerBranch — правило целиком (группа приходит числом)', () => {
  it('догружает группу и берёт её филиал', async () => {
    const res = await resolvePlayerBranch(payloadWith({ id: 5, branch: 3 }), { group: 5, branch: 9 })
    expect(res.branchId).toBe(3)
    expect(res.group?.id).toBe(5)
  })

  it('у группы нет филиала — собственный филиал ребёнка', async () => {
    const res = await resolvePlayerBranch(payloadWith({ id: 5, branch: null }), { group: 5, branch: 9 })
    expect(res.branchId).toBe(9)
  })

  it('группу не прочитали — откат на собственный филиал ребёнка', async () => {
    const res = await resolvePlayerBranch(payloadWith('error'), { group: 5, branch: 9 })
    expect(res.branchId).toBe(9)
    expect(res.group).toBeNull()
  })

  it('у ребёнка нет группы — группа не грузится вообще', async () => {
    const payload = payloadWith({ id: 5, branch: 3 })
    const res = await resolvePlayerBranch(payload, { group: null, branch: 9 })
    expect(res.branchId).toBe(9)
    expect(res.group).toBeNull()
    expect((payload.findByID as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled()
  })

  it('филиала нет нигде — null', async () => {
    const res = await resolvePlayerBranch(payloadWith({ id: 5, branch: null }), { group: 5, branch: null })
    expect(res.branchId).toBeNull()
  })
})
