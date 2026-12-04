import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { cronSecretGuard } from './cronSecret'

// Гейт «канон секрет-гарда крон-эндпоинта — в одном месте» (ADR-0011).
//
// Правило «крон-эндпоинт пускает только по заголовку x-cron-secret» было написано
// в ДВУХ маршрутах (`cron/rsvp-reminders`, `cron/demo-reseed`) — код побайтно
// одинаковый, а ДОКУМЕНТАЦИЯ разошлась: в demo-reseed комментарий предлагал
// вызов с `?secret=` (такой ветки в коде нет), и оператор, идя по комментарию,
// клал секрет в query-строку — ровно та утечка, которую аудит #057 (вектор f)
// закрыл в rsvp-маршруте.
//
// Поэтому гейт проверяет ДВА свойства:
//   1. поведение канона (403 / 401 / пропуск, заголовок-only);
//   2. что копия правила не вернулась: `process.env.CRON_SECRET` в prod-коде
//      читается ТОЛЬКО в каноне.
//
// Приёмка мутационная: вернуть чтение env в крон-маршрут или принять `?secret=`
// — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const CANON_HOME = 'lib/cronSecret.ts'

const walk = (dir: string): string[] => {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full)
  }
  return out
}

// Дерево читается один раз на запуск тест-файла (содержимое во время прогона не
// меняется) — иначе каждый тест перечитывал всю папку заново.
let cachedSources: { rel: string; code: string }[] | null = null

/** Исходники без тестов — правило в тесте проверять можно своими словами. */
const prodSources = (): { rel: string; code: string }[] => {
  if (!cachedSources) {
    cachedSources = walk(SRC).map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))
  }
  return cachedSources.filter(({ rel }) => !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx'))
}

const SECRET = 'cron-secret-for-test'

const withHeader = (value: string): Request =>
  new Request('http://localhost/cron/rsvp-reminders', { headers: { 'x-cron-secret': value } })

const withQuerySecret = (value: string): Request =>
  new Request(`http://localhost/cron/rsvp-reminders?secret=${encodeURIComponent(value)}`)

beforeEach(() => {
  process.env.CRON_SECRET = SECRET
})

afterEach(() => {
  delete process.env.CRON_SECRET
})

describe('канон «секрет-гард крон-эндпоинта»', () => {
  it('нет CRON_SECRET → эндпоинт выключен (403, reason disabled)', async () => {
    delete process.env.CRON_SECRET

    const res = cronSecretGuard(new Request('http://localhost/cron/rsvp-reminders'))

    expect(res).not.toBeNull()
    expect(res!.status).toBe(403)
    expect(await res!.json()).toMatchObject({ ok: false, reason: 'disabled' })
  })

  it('верный секрет в заголовке → пропуск (null)', () => {
    expect(cronSecretGuard(withHeader(SECRET))).toBeNull()
  })

  it('неверный секрет → 401', async () => {
    const res = cronSecretGuard(withHeader('wrong-secret'))

    expect(res).not.toBeNull()
    expect(res!.status).toBe(401)
    expect(await res!.json()).toMatchObject({ ok: false })
  })

  it('заголовка нет → 401', () => {
    const res = cronSecretGuard(new Request('http://localhost/cron/rsvp-reminders'))

    expect(res).not.toBeNull()
    expect(res!.status).toBe(401)
  })

  it('секрет в query-строке НЕ принимается → 401 (регресс на разошедшийся комментарий)', async () => {
    // Именно это обещал комментарий в cron/demo-reseed («вызов с ?secret= или
    // заголовком»). Такой ветки в коде нет: секрет в query оседает в access-логе
    // прокси, истории браузера и Referer (аудит #057, вектор f).
    const res = cronSecretGuard(withQuerySecret(SECRET))

    expect(res).not.toBeNull()
    expect(res!.status).toBe(401)
  })

  it('заголовок и query одновременно: принимается только заголовок', () => {
    const req = new Request(`http://localhost/cron/rsvp-reminders?secret=wrong`, {
      headers: { 'x-cron-secret': SECRET },
    })
    expect(cronSecretGuard(req)).toBeNull()
  })

  it('секрет другой длины → 401 (сравнение постоянного времени, без исключения)', () => {
    const res = cronSecretGuard(withHeader('x'))

    expect(res).not.toBeNull()
    expect(res!.status).toBe(401)
  })
})

describe('копия правила не вернулась', () => {
  it('process.env.CRON_SECRET читается ТОЛЬКО в каноне', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /process\.env\.CRON_SECRET/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('крон-маршруты читают канон, а не env сами', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel.startsWith('app/(frontend)/cron/'))
      .filter(({ code }) => !code.includes('cronSecretGuard'))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('крон-эндпоинтов ровно два — и оба на каноне', () => {
    const cronRoutes = prodSources()
      .map(({ rel }) => rel)
      .filter((rel) => rel.startsWith('app/(frontend)/cron/') && rel.endsWith('/route.ts'))
      .sort()
    expect(cronRoutes).toEqual([
      'app/(frontend)/cron/demo-reseed/route.ts',
      'app/(frontend)/cron/rsvp-reminders/route.ts',
    ])
  })
})
