import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «деньги на экране — по канону» (ADR-0011).
//
// Правило «как печатается сумма» — одно: `formatFee` (`lib/fee.ts`) печатает её с
// разделителем разрядов («2 500 ₽»).
//
// Оно было нарушено в ОДНОМ месте — `app/(frontend)/coach/payment-chats/[id]/page.tsx`:
// сумма последнего платежа печаталась вручную (`последний платёж ${amount} ₽` ⇒
// «2500 ₽»), тогда как все остальные денежные суммы на экранах шли через канон.
// Расхождение было неочевидным: рядом на том же экране сумма цены абонемента
// печаталась каноном, а сумма платежа — своей строкой.
//
// Гейт ловит возврат ручной печати сумм.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'fee.gates.test.ts'
const CANON = 'lib/fee.ts'

/** Экраны, которые печатают денежные суммы — обязаны читать канон. */
const CONSUMERS = [
  'app/(frontend)/parent/payments/page.tsx',
  'app/(frontend)/coach/payments/page.tsx',
  'app/(frontend)/coach/payments/player/[id]/page.tsx',
  'app/(frontend)/coach/payment-chats/[id]/page.tsx',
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
 * Ручная печать суммы: вставленное значение + знак рубля.
 *
 * Ловится форма `${…} ₽` — та, в какой сумма печаталась мимо канона. Подпись поля
 * формы («Сумма, ₽») под это не попадает: вставленного значения в ней нет.
 */
const HAND_WRITTEN_AMOUNT = /\$\{[^}]*\}\s*₽/

describe('канон «деньги на экране» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/fee.ts', () => {
    expect(read(CANON)).toMatch(/export\s+const\s+formatFee/)
  })

  it('правило «печать суммы» определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /export\s+const\s+formatFee\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('ручной печати сумм в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => HAND_WRITTEN_AMOUNT.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(CONSUMERS)('$file печатает суммы по канону', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: сумма печатается мимо канона денег`).toMatch(/formatFee\s*\(/)
    expect(code, `${file}: канон денег не импортирован`).toMatch(/from\s+'[^']*fee'/)
  })
})
