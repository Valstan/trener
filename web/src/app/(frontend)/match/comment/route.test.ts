import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый тест комментария к матчу (промт КАРМАНА #902).
//
// Главный дефект: правило «кем считается автор» было написано в трёх маршрутах
// своими словами, и в комментариях к матчу админ филиала в копии правила
// забыт. Админ открывает матч своей группы (read-скоуп это разрешает), видит
// форму комментария — и получает 403 по форме, которую нельзя отправить.
// Тест фиксирует ровно эту границу: админ филиала комментарий оставляет.
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, findByID, create } = vi.hoisted(() => ({
  auth: vi.fn(),
  findByID: vi.fn(),
  create: vi.fn(),
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({
    auth,
    findByID,
    create,
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  })),
}))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/match/comment', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

/** Админ филиала: персонал своего филиала (не владелец сети). */
const branchAdmin = { id: 5, roles: ['admin'], branch: 3 }
/** Тренер группы. */
const coach = { id: 6, roles: ['coach'] }
/** Заявитель: подтверждённой роли нет. */
const applicant = { id: 7, roles: ['applicant'] }

const match = { id: 42, group: 7 }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  findByID.mockResolvedValue(match)
  create.mockResolvedValue({ id: 1 })
})

describe('match/comment — роль автора комментария', () => {
  it('админ филиала оставляет комментарий (было — 403 по показанной форме)', async () => {
    auth.mockResolvedValue({ user: branchAdmin })

    const res = await POST(post({ matchId: 42, body: 'Хорошая игра' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(create).toHaveBeenCalledTimes(1)
    expect((create.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      match: 42,
      group: 7,
      author: 5,
      authorRole: 'staff',
    })
  })

  it('тренер подписывается как тренер', async () => {
    auth.mockResolvedValue({ user: coach })

    const res = await POST(post({ matchId: 42, body: 'Хорошая игра' }))

    expect(res.status).toBe(200)
    expect((create.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      authorRole: 'coach',
    })
  })

  it('роль не распознана — 403, комментарий не создан', async () => {
    auth.mockResolvedValue({ user: applicant })

    const res = await POST(post({ matchId: 42, body: 'Хорошая игра' }))

    expect(res.status).toBe(403)
    expect(create).not.toHaveBeenCalled()
  })

  it('матча не видно (null из findByID) — 404, комментарий не создан', async () => {
    auth.mockResolvedValue({ user: branchAdmin })
    findByID.mockResolvedValue(null)

    const res = await POST(post({ matchId: 42, body: 'Хорошая игра' }))

    expect(res.status).toBe(404)
    expect(create).not.toHaveBeenCalled()
  })
})
