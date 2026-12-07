import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «актуальная запись абонемента — по канону» (ADR-0011).
//
// Правило «какая запись абонемента считается актуальной» (= максимальное «оплачено
// по» по ребёнку) было написано в ЧЕТЫРЁХ местах — и нигде не записано явно:
//   • app/(frontend)/coach/payments/page.tsx — sort '-paidUntil' + карта
//     «первая запись по ребёнку»;
//   • app/(frontend)/parent/payments/page.tsx — то же;
//   • app/(frontend)/coach/payment-chats/[id]/page.tsx — то же;
//   • app/(frontend)/coach/payments/player/[id]/page.tsx — «первая строка списка».
//
// Поведение СЕЙЧАС сходится, но правила не было: «актуальная» получалась из
// СОРТИРОВКИ (литерал '-paidUntil' в каждом файле), а сам смысл («максимальное
// „оплачено по“») был записан только в коллекции. Новая копия правила не имела
// откуда взять смысл — только форму.
//
// Гейт ловит возврат копии: сортировку по «оплачено по» вне канона и место, которое
// перестало читать канон.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'latestSubscription.gates.test.ts'
const CANON = 'lib/latestSubscription.ts'

/** Места, которые ДОЛЖНЫ брать актуальную запись абонемента из канона. */
const CONSUMERS = [
  'app/(frontend)/coach/payments/page.tsx',
  'app/(frontend)/parent/payments/page.tsx',
  'app/(frontend)/coach/payment-chats/[id]/page.tsx',
  'app/(frontend)/coach/payments/player/[id]/page.tsx',
]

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

const sources = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))

const read = (relPath: string): string => readFileSync(`${SRC}/${relPath}`, 'utf8')

/**
 * Комментарии вырезаются ДО проверки: гейт ищет КОД, а не упоминание правила
 * в тексте (описание дефекта в комментарии — не сам дефект).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Сортировка абонементов по «оплачено по» — своей строкой (в любом направлении).
 *
 * Ловится и вариант с кавычками другого вида, и вариант по возрастанию: копия
 * правила не обязана выглядеть как сегодняшняя.
 */
const INLINE_PAID_UNTIL_SORT = /sort\s*:\s*['"`]-?paidUntil['"`]/

describe('канон «актуальная запись абонемента» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/latestSubscription.ts', () => {
    expect(read(CANON)).toMatch(/export\s+const\s+latestSubscriptionsByPlayer/)
    expect(read(CANON)).toMatch(/export\s+const\s+LATEST_SUBSCRIPTION_SORT/)
  })

  it('правило определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /export\s+const\s+latestSubscriptionsByPlayer\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('сортировки по «оплачено по» вне канона в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => INLINE_PAID_UNTIL_SORT.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(CONSUMERS)('$file читает актуальную запись абонемента из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: актуальная запись абонемента выбрана мимо канона`).toMatch(
      /latestSubscriptionsByPlayer\s*\(/,
    )
    expect(code, `${file}: канон актуальной записи не импортирован`).toMatch(
      /from\s+'[^']*latestSubscription'/,
    )
  })

  it('список абонементов везде отсортирован каноном (свежая запись — вперёд)', () => {
    // Место, которое читает абонементы, но сортирует их своей строкой, — снова
    // правило в копии.
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /collection\s*:\s*'subscriptions'/.test(code))
      .filter(({ code }) => /sort\s*:/.test(stripComments(code)))
      .filter(({ code }) => !/LATEST_SUBSCRIPTION_SORT/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })
})
