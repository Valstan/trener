import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест cron-напоминаний RSVP (промт КАРМАНА #490).
// payload.init не поднимаем: getPayload/@payload-config замоканы — проверяем ровно
// диспетчер route.ts (та же школа, что «чистая логика без БД» в vitest.config).
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, find, update, logger, pushToUser } = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  pushToUser: vi.fn(),
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({ auth, find, update, logger })),
}))
// Канон пуш-рассылки здесь не проверяем — он покрыт своими тестами (lib/push/*).
vi.mock('@/lib/push/fanout', () => ({ pushToUser: (...args: unknown[]) => pushToUser(...args) }))

import { GET } from './route'

const SECRET = 'cron-secret-for-test'

const withSecret = (): Request =>
  new Request('http://localhost/cron/rsvp-reminders', { headers: { 'x-cron-secret': SECRET } })

// Тренировка завтра — попадает в окно 48 ч и требует напоминания.
const soonSession = (over: Record<string, unknown> = {}) => ({
  id: 7,
  group: 3,
  startDate: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  status: 'planned',
  rsvpReminderSentAt: null,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = SECRET
  pushToUser.mockResolvedValue('ok')
  update.mockResolvedValue({ docs: [] })
  find.mockImplementation(async (args: { collection: string }) => {
    if (args.collection === 'training-sessions') return { docs: [soonSession()] }
    if (args.collection === 'players') return { docs: [{ id: 1, group: 3, parent: 42 }] }
    if (args.collection === 'rsvps') return { docs: [] }
    return { docs: [] }
  })
})

describe('cron/rsvp-reminders — отметка «напоминание отправлено»', () => {
  it('штатный прогон: отметка записана, ошибок в журнале нет', async () => {
    const res = await GET(withSecret())

    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, sessions: 1 })
    const marker = update.mock.calls.find(
      (c) => (c[0] as { collection: string }).collection === 'training-sessions',
    )
    expect((marker?.[0] as { data: { rsvpReminderSentAt?: string } }).data.rsvpReminderSentAt).toBeTruthy()
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('сбой записи отметки ПОПАДАЕТ В ЛОГ (было — `.catch(() => {})`, молчание)', async () => {
    // Отметка — ключ дедупа: без неё следующий прогон пришлёт те же напоминания
    // тем же родителям (дубль пользователю), и по журналу было нельзя понять,
    // откуда дубль взялся.
    update.mockRejectedValue(new Error('БД недоступна'))

    const res = await GET(withSecret())

    // Поведение прежнее: прогон best-effort, отметка не критична для результата.
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true })
    // Но причина теперь видна.
    expect(logger.error).toHaveBeenCalled()
    const logged = logger.error.mock.calls[0][0] as { err?: unknown; sessionId?: number }
    expect(logged.err).toBeInstanceOf(Error)
    expect(logged.sessionId).toBe(7)
    expect(logger.error.mock.calls[0][1]).toMatch(/\[cron\/rsvp\]/)
  })

  it('без секрета эндпоинт закрыт (403) — регресс секрет-гарда', async () => {
    delete process.env.CRON_SECRET
    const res = await GET(new Request('http://localhost/cron/rsvp-reminders'))

    expect(res.status).toBe(403)
    expect(find).not.toHaveBeenCalled()
  })
})
