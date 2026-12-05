import { beforeEach, describe, expect, it, vi } from 'vitest'

// Роут-уровневый юнит-тест подписания договора поручения филиалом
// (промт КАРМАНА #765). payload.init не поднимаем: getPayload/@payload-config
// замоканы — проверяем ровно диспетчер route.ts.
vi.mock('@payload-config', () => ({ default: {} }))

const { auth, findByID, find, create, update } = vi.hoisted(() => ({
  auth: vi.fn(),
  findByID: vi.fn(),
  find: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}))
vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({
    auth,
    findByID,
    find,
    create,
    update,
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  })),
}))

import { POST } from './route'

const post = (body: unknown): Request =>
  new Request('http://localhost/coach/legal/sign', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

const owner = { id: 1, roles: ['owner'] }
const branch = {
  id: 2,
  name: 'Филиал',
  operatorName: 'Школа',
  operatorLegalForm: 'ООО',
  operatorInn: '1234567890',
  operatorAddress: 'г. Ватск, ул. Ленина, 1',
  operatorEmail: 'school@example.ru',
  operatorPhone: '+7 000 000-00-00',
  processorAgreementSignedAt: null,
}
const document = { id: 7, version: '2026-07-11', contentHash: 'hash-1' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  find.mockResolvedValue({ docs: [document] })
})

describe('coach/legal/sign — подпись договора поручения', () => {
  it('сбой базы на чтении филиала — 500, и причина ПОПАДАЕТ В ЛОГ', async () => {
    // Раньше `.catch(() => null)` превращал сбой базы в «филиал не найден» (404):
    // владелец видел «филиала нет», а на самом деле упала база.
    auth.mockResolvedValue({ user: owner })
    findByID.mockRejectedValue(new Error('БД недоступна'))

    const res = await POST(post({ branchId: 2 }))

    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ ok: false })
    expect(console.error).toHaveBeenCalled()
    expect((vi.mocked(console.error).mock.calls[0][1] as Error).message).toBe('БД недоступна')
    expect(create).not.toHaveBeenCalled()
  })

  it('филиала нет (null из findByID) — 404, и это НЕ сбой базы', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockResolvedValue(null)

    const res = await POST(post({ branchId: 2 }))

    expect(res.status).toBe(404)
    expect(create).not.toHaveBeenCalled()
    // Отсутствие записи — штатный отказ, логировать нечего.
    expect(console.error).not.toHaveBeenCalled()
  })

  it('штатный путь: подпись записана в неизменяемый журнал', async () => {
    auth.mockResolvedValue({ user: owner })
    findByID.mockResolvedValue(branch)
    create.mockResolvedValue({ id: 11 })
    update.mockResolvedValue({ id: 2 })

    const res = await POST(post({ branchId: 2 }))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(create).toHaveBeenCalledTimes(1)
    expect((create.mock.calls[0][0] as { data: Record<string, unknown> }).data).toMatchObject({
      kind: 'processing_agreement',
      action: 'signed',
      document: 7,
      branch: 2,
    })
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('id СТРОКОЙ — 400 «плохой ввод»: тип значения в теле JSON — часть контракта', async () => {
    // Промт КАРМАНА #1294. Раньше маршрут принимал «2» строкой (текстовая форма
    // идентификатора), тогда как соседние маршруты тот же ввод отвергали.
    auth.mockResolvedValue({ user: owner })

    const res = await POST(post({ branchId: '2' }))

    expect(res.status).toBe(400)
    expect(findByID).not.toHaveBeenCalled()
    expect(create).not.toHaveBeenCalled()
  })
})
