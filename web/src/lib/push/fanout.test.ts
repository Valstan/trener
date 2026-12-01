import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Payload } from 'payload'

import { pushToUser, pushToUsers } from './fanout'
import { sendPushToUser } from './send'

// Канон «разослать пуш адресатам» (ADR-0011: одна реализация правила, читают все).
//
// Правило «позвать каждого и НЕ уронить вызывающего» было скопировано в двенадцать
// мест, и копии разошлись: четыре места глотали ошибку пуша МОЛЧА (`.catch(() => {})`)
// — сбой отправки не попадал ни в один лог. Тесты держат контракт канона:
//   • успех → возвращаем итог отправки, ошибок в логе нет;
//   • сбой   → ошибка В ЛОГЕ, вызывающий не падает (best-effort, R5);
//   • strict → ошибка пробрасывается (поведение cron-напоминаний сохранено);
//   • падение одному адресату не рвёт рассылку остальным.
vi.mock('./send', () => ({ sendPushToUser: vi.fn(async () => 'ok') }))

const message = { title: 'Тест', body: 'Тест' } as never

const fakePayload = () => {
  const logger = { error: vi.fn(), info: vi.fn() }
  return { payload: { logger } as unknown as Payload, logger }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(sendPushToUser).mockResolvedValue('ok')
})

describe('pushToUser — канон отправки пуша одному', () => {
  it('успех — возвращаем итог, в логе ошибок нет', async () => {
    vi.mocked(sendPushToUser).mockResolvedValueOnce('ok')
    const { payload, logger } = fakePayload()

    const outcome = await pushToUser(payload, 7, message, { errorText: 'пуш не отправлен' })

    expect(outcome).toBe('ok')
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('сбой — ошибка в логе, вызывающий не падает (best-effort)', async () => {
    vi.mocked(sendPushToUser).mockRejectedValueOnce(new Error('подписка протухла'))
    const { payload, logger } = fakePayload()

    const outcome = await pushToUser(payload, 7, message, {
      context: { announcementId: 3 },
      errorText: '[announce] пуш не отправлен',
    })

    expect(outcome).toBeNull()
    expect(logger.error).toHaveBeenCalledTimes(1)
    const logged = logger.error.mock.calls[0][0] as Record<string, unknown>
    expect(logged.announcementId).toBe(3)
    expect(logged.userId).toBe(7)
  })

  it('strict — сбой пробрасывается вызывающему', async () => {
    vi.mocked(sendPushToUser).mockRejectedValueOnce(new Error('БД недоступна'))
    const { payload, logger } = fakePayload()

    await expect(
      pushToUser(payload, 7, message, { errorText: '[cron/rsvp] пуш не отправлен', onError: 'strict' }),
    ).rejects.toThrow('БД недоступна')
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})

describe('pushToUsers — рассылка многим', () => {
  it('все адресаты получили — счётчик полный', async () => {
    vi.mocked(sendPushToUser).mockResolvedValue('ok')
    const { payload } = fakePayload()

    const res = await pushToUsers(payload, [1, 2, 3], message, { errorText: 'пуш не отправлен' })

    expect(res).toEqual({ pushed: 3, total: 3 })
    expect(sendPushToUser).toHaveBeenCalledTimes(3)
  })

  it('падение одному не рвёт рассылку остальным (и не считается успехом)', async () => {
    vi.mocked(sendPushToUser).mockResolvedValueOnce('ok')
    vi.mocked(sendPushToUser).mockRejectedValueOnce(new Error('пуш down'))
    vi.mocked(sendPushToUser).mockResolvedValueOnce('ok')
    const { payload, logger } = fakePayload()

    const res = await pushToUsers(payload, [1, 2, 3], message, { errorText: 'пуш не отправлен' })

    expect(res).toEqual({ pushed: 2, total: 3 })
    expect(sendPushToUser).toHaveBeenCalledTimes(3)
    expect(logger.error).toHaveBeenCalledTimes(1)
  })

  it('принимает Set адресатов (как у фан-аутов) и считает их', async () => {
    vi.mocked(sendPushToUser).mockResolvedValue('ok')
    const { payload } = fakePayload()

    const res = await pushToUsers(payload, new Set([4, 5]), message, { errorText: 'пуш не отправлен' })

    expect(res).toEqual({ pushed: 2, total: 2 })
  })

  it('пустой набор адресатов — пустая рассылка', async () => {
    const { payload } = fakePayload()

    const res = await pushToUsers(payload, [], message, { errorText: 'пуш не отправлен' })

    expect(res).toEqual({ pushed: 0, total: 0 })
    expect(sendPushToUser).not.toHaveBeenCalled()
  })
})
