import { beforeEach, describe, expect, it, vi } from 'vitest'

// Регресс-тест канона «прочитать тело JSON-запроса» на маршрутах
// (web/src/lib/requestBody.ts, промт КАРМАНА #932).
//
// ДЕФЕКТ, который закрывает этот файл. Тело `null` — ВАЛИДНЫЙ JSON:
// `JSON.parse('null')` не бросает исключение, а возвращает null. Маршруты,
// которые разыменовывали разобранное тело без проверки, на таком теле падали
// TypeError'ом — и клиент получал 500 (с записью в журнал) вместо 400
// «плохой ввод». Таких маршрутов было ПЯТЬ:
//   • POST /chat/read          — `((await req.json()) as …).topicId`;
//   • POST /coach/match        — `const { groupId } = parsed`;
//   • POST /coach/match/result — `const { matchId } = parsed`;
//   • POST /coach/payment      — `parsed.playerId`;
//   • POST /coach/import/run   — `body.branchId`.
//
// Проверяем ровно два свойства: ответ — 400, и в журнал НЕ попало «ошибка
// сервера» (console.error не вызывался). Второе — и есть разница между
// «клиент прислал мусор» и «упал сервер».

vi.mock('@payload-config', () => ({ default: {} }))

const { auth } = vi.hoisted(() => ({ auth: vi.fn() }))

vi.mock('payload', () => ({
  getPayload: vi.fn(async () => ({
    auth,
    logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
    find: vi.fn(async () => ({ docs: [] })),
    findByID: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    count: vi.fn(async () => ({ totalDocs: 0 })),
  })),
  Forbidden: class Forbidden extends Error {},
  // apiErrorResponse (lib/apiErrorResponse.ts) отличает публичную ошибку Payload
  // от прочих: без этого класса маршрут упал бы с «No APIError export».
  APIError: class APIError extends Error {
    isPublic = false
  },
}))

// Гейт согласия 152-ФЗ — к телу запроса отношения не имеет: снимаем его, чтобы
// проверка была про ввод, а не про согласие.
vi.mock('@/lib/consentGate', () => ({ consentRequiredResponse: vi.fn(async () => null) }))

// Владение группой — не reached: тело не проходит разбор, и маршрут отвечает
// 400 ДО проверки владения.
vi.mock('@/lib/groupScope', () => ({ staffCanManageGroup: vi.fn(async () => true) }))

import { POST as chatRead } from '@/app/(frontend)/chat/read/route'
import { POST as coachImportRun } from '@/app/(frontend)/coach/import/run/route'
import { POST as coachMatch } from '@/app/(frontend)/coach/match/route'
import { POST as coachMatchResult } from '@/app/(frontend)/coach/match/result/route'
import { POST as coachPayment } from '@/app/(frontend)/coach/payment/route'

/** Запрос с ТЕЛОМ `null` — валидный JSON, но не объект. */
const postNull = (url: string): Request =>
  new Request(`http://localhost${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: 'null',
  })

/** Запрос с битым телом — не JSON вовсе. */
const postGarbage = (url: string): Request =>
  new Request(`http://localhost${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{не json',
  })

const owner = { id: 1, roles: ['owner'], name: 'Владелец' }

beforeEach(() => {
  vi.clearAllMocks()
  auth.mockResolvedValue({ user: owner })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

const CASES: { name: string; url: string; post: (req: Request) => Promise<Response> }[] = [
  { name: 'POST /chat/read', url: '/chat/read', post: chatRead },
  { name: 'POST /coach/match', url: '/coach/match', post: coachMatch },
  { name: 'POST /coach/match/result', url: '/coach/match/result', post: coachMatchResult },
  { name: 'POST /coach/payment', url: '/coach/payment', post: coachPayment },
  { name: 'POST /coach/import/run', url: '/coach/import/run', post: coachImportRun },
]

describe('тело `null` (валидный JSON, но не объект) — 400, а не 500', () => {
  it.each(CASES)('$name: тело null → 400', async ({ url, post }) => {
    const res = await post(postNull(url))
    expect(res.status).toBe(400)
  })

  it.each(CASES)('$name: тело null не логируется как ошибка сервера', async ({ url, post }) => {
    await post(postNull(url))
    // Раньше здесь был TypeError → catch → console.error + 500.
    expect(console.error).not.toHaveBeenCalled()
  })

  it.each(CASES)('$name: битое тело → 400', async ({ url, post }) => {
    const res = await post(postGarbage(url))
    expect(res.status).toBe(400)
    expect(console.error).not.toHaveBeenCalled()
  })
})
