import type { Payload } from 'payload'
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'

import { sendPushToUser } from './send'
import { buildAnnouncementMessage } from './message'

// Регресс на «ошибка доставки глотается молча».
//
// До правки в lib/push/send.ts стояло `.catch(() => {})` в трёх местах: запись метки
// последней успешной отправки, запись счётчика ошибок и удаление мёртвой подписки.
// Сбой любой из этих записей не попадал НИ В ОДИН лог:
//   • устройство молча переставало быть наблюдаемым («подписка не работает, а мы не
//     знали»);
//   • мёртвый адрес оставался в Devices и обстреливался КАЖДЫМ пушем — бесконечный
//     цикл отказа, невидимый по журналу.
//
// ВТОРАЯ ДЫРА в том же месте (закрыта этой же правкой): сама ошибка ОТПРАВКИ
// (`web-push.sendNotification`) глоталась catch'ом и в журнал не попадала НИКОГДА.
// Следом оставался только счётчик failureCount — по журналу было нельзя понять,
// ЧТО именно сломалось (401 от VAPID, 400 «битая подписка», 429, таймаут сети).
//
// Тест проверяет ОБЕ стороны: ошибка теперь видна в журнале И внешнее поведение
// (результат доставки) не изменилось — доставка best-effort, сбой диагностики не
// роняет отправку.

const sendNotification = vi.fn()

vi.mock('web-push', () => ({
  default: {
    setVapidDetails: vi.fn(),
    sendNotification: (...args: unknown[]) => sendNotification(...args),
  },
}))

const OLD_ENV = process.env

const device = {
  id: 10,
  endpoint: 'https://push.example/abc',
  p256dh: 'p',
  auth: 'a',
  failureCount: 0,
}

type Mock = {
  payload: Payload
  logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
  update: ReturnType<typeof vi.fn>
  del: ReturnType<typeof vi.fn>
}

const mockPayload = (opts: { updateFails?: boolean; deleteFails?: boolean } = {}): Mock => {
  const update = vi.fn().mockResolvedValue({})
  if (opts.updateFails) update.mockRejectedValue(new Error('db down'))
  const del = vi.fn().mockResolvedValue({ docs: [] })
  if (opts.deleteFails) del.mockRejectedValue(new Error('db down'))
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
  const payload = {
    findByID: vi.fn().mockResolvedValue({ id: 1, demo: false, roles: ['coach'] }),
    count: vi.fn().mockResolvedValue({ totalDocs: 1 }),
    find: vi.fn().mockResolvedValue({ docs: [device] }),
    update,
    delete: del,
    logger,
  } as unknown as Payload
  return { payload, logger, update, del }
}

beforeEach(() => {
  process.env = { ...OLD_ENV, NEXT_PUBLIC_VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv' }
  sendNotification.mockReset()
  sendNotification.mockResolvedValue({ statusCode: 201 })
})

afterAll(() => {
  process.env = OLD_ENV
})

describe('диагностика доставки: сбой виден в журнале, доставку не роняет', () => {
  it('успешная отправка: сбой записи lastSuccessAt попадает в лог, результат прежний — ok', async () => {
    const { payload, logger } = mockPayload({ updateFails: true })

    const result = await sendPushToUser(payload, 1, buildAnnouncementMessage())

    expect(result).toBe('ok')
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.error.mock.calls[0][1]).toMatch(/\[push\]/)
  })

  it('причина сбоя отправки видна в журнале (раньше глоталась молча)', async () => {
    // Сбой отправки, запись счётчика прошла — в журнале РОВНО одна строка: сама
    // причина. Раньше её не было вовсе: следом оставался только счётчик.
    const boom = Object.assign(new Error('boom'), { statusCode: 500 })
    sendNotification.mockRejectedValue(boom)
    const { payload, logger } = mockPayload()

    const result = await sendPushToUser(payload, 1, buildAnnouncementMessage())

    expect(result).toBe('failed')
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.error.mock.calls[0][0]).toMatchObject({ err: boom, statusCode: 500 })
    expect(logger.error.mock.calls[0][1]).toMatch(/\[push\]/)
  })

  it('мёртвая подписка (404): сбой удаления попадает в лог, результат прежний — failed', async () => {
    sendNotification.mockRejectedValue(Object.assign(new Error('gone'), { statusCode: 404 }))
    const { payload, logger, del } = mockPayload({ deleteFails: true })

    const result = await sendPushToUser(payload, 1, buildAnnouncementMessage())

    expect(result).toBe('failed')
    expect(del).toHaveBeenCalledTimes(1)
    // Причина отправки — warn (штатная чистка мёртвой подписки), сбой удаления — error.
    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0][0]).toMatchObject({ statusCode: 404 })
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(logger.error.mock.calls[0][1]).toMatch(/\[push\]/)
  })

  it('обычная ошибка отправки: сбой записи счётчика попадает в лог, результат прежний — failed', async () => {
    sendNotification.mockRejectedValue(Object.assign(new Error('boom'), { statusCode: 500 }))
    const { payload, logger, update } = mockPayload({ updateFails: true })

    const result = await sendPushToUser(payload, 1, buildAnnouncementMessage())

    expect(result).toBe('failed')
    expect(update).toHaveBeenCalled()
    // Две строки: сначала причина отправки, затем сбой записи счётчика.
    expect(logger.error).toHaveBeenCalledTimes(2)
    expect(logger.error.mock.calls[0][1]).toMatch(/\[push\]/)
    expect(logger.error.mock.calls[1][1]).toMatch(/\[push\]/)
  })

  it('штатный случай: ошибок нет — в журнале пусто (новых записей не плодим)', async () => {
    const { payload, logger } = mockPayload()

    const result = await sendPushToUser(payload, 1, buildAnnouncementMessage())

    expect(result).toBe('ok')
    expect(logger.error).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })
})
