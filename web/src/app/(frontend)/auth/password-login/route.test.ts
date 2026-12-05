import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый тест входа по паролю (промт КАРМАНА #1380). payload.init не
// поднимаем: getPayload/@payload-config замоканы — проверяем ровно диспетчер
// route.ts.
vi.mock('@payload-config', () => ({ default: {} }))

const { getPayload } = vi.hoisted(() => ({ getPayload: vi.fn() }))
vi.mock('payload', () => ({ getPayload }))
vi.mock('payload/shared', () => ({ generatePayloadCookie: vi.fn(() => 'payload-token=token') }))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/auth/password-login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const CHILD_EMAIL = 'ivan@2024@children.trener.invalid'
const CHILD = { id: 3, roles: ['child'], email: CHILD_EMAIL }

let login: ReturnType<typeof vi.fn>
let find: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  login = vi.fn()
  find = vi.fn().mockResolvedValue({ docs: [] })
  getPayload.mockResolvedValue({
    login,
    find,
    collections: { users: { config: { auth: { tokenExpiration: 7200 } } } },
    config: { cookiePrefix: 'payload' },
  })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('auth/password-login — развилка «адрес или логин ребёнка»', () => {
  it('взрослый входит по адресу — и таблица логинов НЕ трогается (как раньше)', async () => {
    login.mockResolvedValue({ token: 't', user: { id: 5, roles: ['parent'] } })

    const res = await POST(post({ email: 'Parent@Example.ru', password: 'secret-password' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, redirect: '/parent' })
    expect(login).toHaveBeenCalledTimes(1)
    expect((login.mock.calls[0][0] as { data: { email: string } }).data.email).toBe('parent@example.ru')
    expect(find).not.toHaveBeenCalled()
  })

  it('ребёнок входит по логину БЕЗ «@» (штатный путь, поведение прежнее)', async () => {
    find.mockResolvedValue({ docs: [{ id: 3, roles: ['child'], email: 'ivan@children.trener.invalid' }] })
    login.mockResolvedValue({ token: 't', user: CHILD })

    const res = await POST(post({ email: 'ivan', password: 'secret-password' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, redirect: '/child' })
    expect((find.mock.calls[0][0] as { where: unknown }).where).toEqual({
      and: [{ login: { equals: 'ivan' } }, { roles: { in: ['child'] } }],
    })
  })

  it('ГЛАВНЫЙ ДЕФЕКТ: логин ребёнка С «@» — вход работает (раньше был невозможен)', async () => {
    // Логины детей — свободный текст (users.login доступен владельцу), и «@» в
    // них возможен. Развилка по «@» отправляла такой идентификатор в адресную
    // ветку, до таблицы логинов он не доходил, и ребёнок не мог войти вообще:
    // отказ выглядел как «неверный пароль».
    find.mockResolvedValue({ docs: [CHILD] })
    login.mockImplementation(async ({ data }: { data: { email: string } }) => {
      if (data.email !== CHILD_EMAIL) throw new Error('нет такого пользователя')
      return { token: 't', user: CHILD }
    })

    const res = await POST(post({ email: 'ivan@2024', password: 'secret-password' }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, redirect: '/child' })
    // Сначала — попытка по адресу (как раньше), затем — по логину ребёнка.
    expect(login).toHaveBeenCalledTimes(2)
    expect((login.mock.calls[1][0] as { data: { email: string } }).data.email).toBe(CHILD_EMAIL)
  })

  it('неверный пароль ребёнка — тот же generic-отказ 401 (прав не выдаёт)', async () => {
    find.mockResolvedValue({ docs: [CHILD] })
    login.mockRejectedValue(new Error('неверные учётные данные'))

    const res = await POST(post({ email: 'ivan@2024', password: 'wrong-password' }))

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ ok: false, reason: 'invalid' })
  })

  it('несуществующий идентификатор — 401 generic (анти-enumeration не нарушен)', async () => {
    login.mockRejectedValue(new Error('нет такого пользователя'))

    const res = await POST(post({ email: 'nobody@example.ru', password: 'secret-password' }))

    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ ok: false, reason: 'invalid' })
  })

  it('пустой ввод — 400, без обращения к базе', async () => {
    const res = await POST(post({ email: '   ', password: '' }))

    expect(res.status).toBe(400)
    expect(login).not.toHaveBeenCalled()
    expect(find).not.toHaveBeenCalled()
  })

  it('сбой сервера — 500, и причина ПОПАДАЕТ В ЛОГ', async () => {
    getPayload.mockRejectedValue(new Error('БД недоступна'))

    const res = await POST(post({ email: 'parent@example.ru', password: 'secret-password' }))

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(console.error).toHaveBeenCalled()
  })
})
