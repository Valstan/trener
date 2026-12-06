import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  acceptInviteByEmail,
  readVerdict,
  registerByEmail,
  requestLoginLink,
  submitBranchContext,
  type WriteVerdict,
} from './clientWrite'

// Канон «клиентская запись — вердикт сервера»: проверяем, что вердикт читается
// по коду ответа, причина достаётся из тела, а обрыв сети считается отказом.

describe('readVerdict — вердикт ответа сервера', () => {
  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  it('2xx: запись принята, тело разобрано, причины нет', async () => {
    const verdict = await readVerdict<{ ok?: boolean }>(json({ ok: true }))
    expect(verdict.ok).toBe(true)
    expect(verdict.status).toBe(200)
    expect(verdict.reason).toBeNull()
    expect(verdict.body).toEqual({ ok: true })
  })

  it('отказ с причиной: причина достаётся из тела', async () => {
    const verdict = await readVerdict(json({ ok: false, error: 'Счёт матча — от 0 до 999' }, 400))
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe(400)
    expect(verdict.reason).toBe('Счёт матча — от 0 до 999')
  })

  it('пустая причина — это НЕТ причины (иначе пользователь увидит пустоту)', async () => {
    const verdict = await readVerdict(json({ ok: false, error: '' }, 400))
    expect(verdict.reason).toBeNull()
  })

  it('причина не строка — её нет', async () => {
    const verdict = await readVerdict(json({ ok: false, error: 42 }, 400))
    expect(verdict.reason).toBeNull()
  })

  it('тело без поля error — причины нет', async () => {
    const verdict = await readVerdict(json({ ok: false }, 403))
    expect(verdict.reason).toBeNull()
    expect(verdict.ok).toBe(false)
  })

  it('тело не JSON (пустой ответ, HTML-заглушка) — вердикт по коду, причина отсутствует', async () => {
    const verdict = await readVerdict(new Response('<html>proxy</html>', { status: 502 }))
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe(502)
    expect(verdict.reason).toBeNull()
    expect(verdict.body).toBeNull()
  })
})

describe('отправка записи — вердикт не теряется', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const stubFetch = (impl: (url: string, init?: RequestInit) => Promise<Response> | Response) => {
    const fetchMock = vi.fn(impl)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it.each([
    [400, 'плохой ввод'],
    [401, 'нет сессии'],
    [403, 'нет прав'],
    [409, 'гонка'],
    [429, 'лимит частоты'],
    [500, 'сбой сервера'],
  ])('отказ %i (%s) → ok=false, статус виден', async (status) => {
    stubFetch(() => new Response(JSON.stringify({ ok: false }), { status }))
    const verdict = await requestLoginLink('parent@example.ru')
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe(status)
  })

  it('сеть отвалилась → отказ (status 0), исключение наружу не выходит', async () => {
    stubFetch(() => {
      throw new Error('network down')
    })
    const verdict: WriteVerdict = await requestLoginLink('parent@example.ru')
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe(0)
    expect(verdict.reason).toBeNull()
  })

  it('ссылка для входа уходит на /auth/request-login', async () => {
    const fetchMock = stubFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await requestLoginLink('parent@example.ru')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/auth/request-login')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ email: 'parent@example.ru' })
  })

  it('саморегистрация уходит на /auth/register', async () => {
    const fetchMock = stubFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await registerByEmail('parent@example.ru')
    const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/auth/register')
  })

  it('принятие приглашения уходит на /auth/accept-invite с токеном и адресом', async () => {
    const fetchMock = stubFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await acceptInviteByEmail('tok123', 'parent@example.ru')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/auth/accept-invite')
    expect(JSON.parse(String(init.body))).toEqual({ token: 'tok123', email: 'parent@example.ru' })
  })

  it('смена контекста филиала уходит на /coach/branch (null = «все филиалы»)', async () => {
    const fetchMock = stubFetch(() => new Response(JSON.stringify({ ok: true }), { status: 200 }))
    await submitBranchContext(null)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/coach/branch')
    expect(JSON.parse(String(init.body))).toEqual({ branchId: null })
  })

  it('отказ сервера виден и в статусе, и в причине', async () => {
    stubFetch(() => new Response(JSON.stringify({ ok: false, error: 'Нет доступа' }), { status: 401 }))
    const verdict = await submitBranchContext(7)
    expect(verdict.ok).toBe(false)
    expect(verdict.status).toBe(401)
    expect(verdict.reason).toBe('Нет доступа')
  })
})
