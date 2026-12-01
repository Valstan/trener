import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayloadRequest } from 'payload'

import { sendPushToUser } from '../lib/push/send'
import { fanOutPaymentMessage } from './fanOutPaymentMessage'

// Фан-аут платёжного сообщения. Ключевая проверка изоляции демо (D-029/#166):
// демо-реплика не должна уведомлять НИКОГО живого — получатели здесь глобальные
// `roles:['owner']`, среди них живой владелец, которого sendPushToUser НЕ режет
// (он проверяет только адресата, а живой owner не demo).
//
// Раньше глушитель смотрел ТОЛЬКО на doc.demoGuest — его ставит хук demoGuestLimit
// витринному гостю. Но ночной демо-СИД (lib/demo/seedDemo.ts) пишет платёжные
// сообщения через Local API без user → demoGuest=false, и демо-реплика родителя
// уходила пушем ЖИВОМУ владельцу («Вопрос по оплате»).
// Теперь признак «демо» берётся у ИСТОЧНИКА: демо ↔ демо, живой ↔ живой.

vi.mock('../lib/push/send', () => ({ sendPushToUser: vi.fn(async () => 'ok') }))

type AnyArgs = Record<string, unknown>

type World = {
  thread?: { id: number; parent: number; branch: number }
  users?: { id: number; demo?: boolean }[]
}

const makeReq = (world: World) => {
  const logger = { info: vi.fn(), error: vi.fn() }
  const find = vi.fn(async ({ collection }: AnyArgs) => {
    if (collection === 'users') return { docs: world.users ?? [] }
    return { docs: [] }
  })
  const findByID = vi.fn(async ({ collection, id }: AnyArgs) => {
    if (collection === 'payment-threads') return world.thread ?? { id: 1, parent: 9, branch: 3 }
    const user = (world.users ?? []).find((u) => u.id === id)
    return user ?? { id, demo: false }
  })
  const req = { payload: { find, findByID, logger } } as unknown as PayloadRequest
  return { req, find, findByID, logger }
}

const run = (args: { doc: AnyArgs; operation: 'create' | 'update'; req: PayloadRequest }) =>
  fanOutPaymentMessage(args as never)

const pushedTo = () =>
  vi.mocked(sendPushToUser).mock.calls.map((c) => Number(c[1])).sort((a, b) => a - b)

beforeEach(() => {
  vi.mocked(sendPushToUser).mockReset()
  vi.mocked(sendPushToUser).mockImplementation(async () => 'ok' as never)
})

describe('fanOutPaymentMessage — изоляция демо', () => {
  it('demoGuest:true → ни одного похода за получателями, ни одного пуша', async () => {
    const { req, find, findByID } = makeReq({ users: [{ id: 1, demo: false }] })

    const out = await run({
      doc: { thread: 1, author: 5, authorRole: 'parent', demoGuest: true },
      operation: 'create',
      req,
    })

    expect(out).toEqual({ thread: 1, author: 5, authorRole: 'parent', demoGuest: true })
    expect(findByID).not.toHaveBeenCalled() // вышли до чтения нити
    expect(find).not.toHaveBeenCalled() // и до поиска владельцев
    expect(sendPushToUser).not.toHaveBeenCalled()
  })

  it('реплика ДЕМО-родителя → пуш только демо-персоналу, живой владелец НЕ получает', async () => {
    const { req } = makeReq({
      thread: { id: 1, parent: 9, branch: 3 },
      users: [
        { id: 9, demo: true }, // демо-родитель (автор)
        { id: 1, demo: false }, // живой владелец — его отсекаем
        { id: 3, demo: true }, // демо-владелец
      ],
    })
    await run({ doc: { thread: 1, author: 9, authorRole: 'parent' }, operation: 'create', req })
    expect(pushedTo()).toEqual([3])
  })

  it('реплика ЖИВОГО родителя → пуш живому персоналу, демо-персонал отсечён', async () => {
    const { req } = makeReq({
      thread: { id: 1, parent: 9, branch: 3 },
      users: [
        { id: 9, demo: false }, // родитель (автор)
        { id: 1, demo: false }, // живой владелец
        { id: 2, demo: false }, // админ филиала
        { id: 3, demo: true }, // демо-владелец — его отсекаем
      ],
    })
    await run({ doc: { thread: 1, author: 9, authorRole: 'parent' }, operation: 'create', req })
    expect(pushedTo()).toEqual([1, 2])
  })

  it('реплика ДЕМО-бухгалтерии в ЖИВОЙ нити → пуша нет (витрина не пишет живым)', async () => {
    const { req } = makeReq({
      thread: { id: 1, parent: 9, branch: 3 },
      users: [
        { id: 9, demo: false }, // живой родитель (адресат)
        { id: 5, demo: true }, // демо-бухгалтерия (автор)
      ],
    })
    await run({ doc: { thread: 1, author: 5, authorRole: 'staff' }, operation: 'create', req })
    expect(pushedTo()).toEqual([])
  })

  it('реплика ЖИВОЙ бухгалтерии → пуш живому родителю нити', async () => {
    const { req } = makeReq({
      thread: { id: 1, parent: 9, branch: 3 },
      users: [
        { id: 9, demo: false }, // живой родитель (адресат)
        { id: 5, demo: false }, // живая бухгалтерия (автор)
      ],
    })
    await run({ doc: { thread: 1, author: 5, authorRole: 'staff' }, operation: 'create', req })
    expect(pushedTo()).toEqual([9])
  })

  it('обычное сообщение (без demoGuest) — нить читается, служебные find с overrideAccess', async () => {
    const { req, find, findByID } = makeReq({ thread: { id: 1, parent: 9, branch: 3 }, users: [{ id: 9, demo: false }] })

    await run({ doc: { thread: 1, author: 9, authorRole: 'parent' }, operation: 'create', req })

    expect(findByID).toHaveBeenCalled() // дошли до чтения нити
    for (const call of find.mock.calls) expect((call[0] as AnyArgs).overrideAccess).toBe(true) // G90
    for (const call of findByID.mock.calls) expect((call[0] as AnyArgs).overrideAccess).toBe(true)
  })

  it('operation !== create — no-op', async () => {
    const { req, findByID } = makeReq({})
    await run({ doc: { thread: 1 }, operation: 'update', req })
    expect(findByID).not.toHaveBeenCalled()
    expect(sendPushToUser).not.toHaveBeenCalled()
  })
})
