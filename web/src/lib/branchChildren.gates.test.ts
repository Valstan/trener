import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «дети филиала — в одном месте» (ADR-0011: правило — в одном месте).
//
// Класс дефекта: правило «какие дети в скоупе персонала филиала» было написано
// в ПЯТИ местах — access «players» для админа и для тренера, read/create
// «subscriptions», маршрут записи оплаты и экран «Оплата» с контекстом филиала.
// Копии разошлись, и самое дорогое расхождение было неочевидным: безгрупповые
// дети филиала были в скоупе ЗАПИСИ оплаты, но не в скоупе ЧТЕНИЯ. Админ
// записывал оплату ребёнку без группы — и не видел её: на экране «Оплата» тот
// показывался как «оплата не отмечена», а платёж не попадал в «Собрано за
// месяц». Запись есть, денег в итоге нет, и по журналу это не выглядит как
// ошибка.
//
// Позже (промт КАРМАНА #1337) коллекция «subscriptions» перестала читать это
// правило напрямую: у неё появился свой канон скоупа абонементов
// (lib/subscriptionScope.ts), и «дети филиала» читает уже ОН.
//
// Приёмка мутационная: вернуть в любое из мест СВОЮ копию правила (форма
// «безгрупповой ребёнок» — `group: { exists: false }` рядом с `branch`) — этот
// тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'branchChildren.gates.test.ts'
const CANON = 'lib/branchChildren.ts'

/** Места, которые ДОЛЖНЫ читать правило из канона. */
const CONSUMERS = [
  'collections/Players.ts',
  'lib/subscriptionScope.ts',
  'app/(frontend)/coach/payment/route.ts',
  'app/(frontend)/coach/payments/page.tsx',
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

const rel = (file: string): string => relative(SRC, file).split(sep).join('/')

const sources = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({ rel: rel(file), code: readFileSync(file, 'utf8') }))

const read = (relPath: string): string => readFileSync(`${SRC}/${relPath}`, 'utf8')

/**
 * Комментарии вырезаются ДО проверки: гейт ищет КОД, а не упоминание правила
 * в тексте (описание дефекта в комментарии — не сам дефект). Ложное срабатывание
 * хуже отсутствия гейта (правило репозитория).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Форма «безгрупповой ребёнок» — визитная карточка этой копии правила.
 *
 * Ищется не просто `group: { exists: false }` (такая форма есть и у других
 * правил — например, у удаления сетевых объявлений в демо-сиде), а СОЧЕТАНИЕ
 * «без группы» И «филиал» рядом: именно так выглядит копия правила «дети
 * филиала».
 */
const GROUP_LESS_SHAPE = /group:\s*\{\s*exists:\s*false\s*\}/
const BRANCH_NEARBY = /branch/

/** Есть ли в коде место, где «без группы» стоит рядом с «филиал». */
const hasInlineCopy = (code: string): boolean => {
  const stripped = stripComments(code)
  const re = new RegExp(GROUP_LESS_SHAPE, 'g')
  let match: RegExpExecArray | null
  while ((match = re.exec(stripped)) !== null) {
    const around = stripped.slice(Math.max(0, match.index - 200), match.index + 200)
    if (BRANCH_NEARBY.test(around)) return true
  }
  return false
}

describe('канон «дети филиала» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/branchChildren.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const branchChildrenWhere')
    expect(code).toContain('export const branchChildrenIds')
  })

  it.each(CONSUMERS)('$file читает правило только из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: правило читается не из канона`).toContain('branchChildren')
  })

  it('своей копии правила («безгрупповой ребёнок») в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel: r, code }) => r !== CANON && hasInlineCopy(code))
      .map(({ rel: r }) => r)
    expect(offenders).toEqual([])
  })

  it('локальной копии «id детей по группам» в коллекции абонементов нет', () => {
    // Раньше в collections/Subscriptions.ts жил свой хелпер playerIdsByGroups —
    // копия правила «дети групп» рядом с каноном «дети филиала».
    const subs = stripComments(read('collections/Subscriptions.ts'))
    expect(subs).not.toContain('playerIdsByGroups')
  })
})
