import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «филиал ребёнка — одно правило» (ADR-0011: правило — в одном месте).
//
// Правило «чей это филиал у ребёнка» живёт в каноне (lib/playerBranch.ts): филиал
// ЕГО ГРУППЫ, иначе собственный филиал ребёнка. Пять потребителей читают его.
//
// Гейт в lib/canonRules.gates.test.ts ловит копию правила в ОДНОЙ форме — «своя
// загрузка группы рядом с откатом `?? .branch`». Копия в ДРУГОЙ форме для него была
// невидима: «филиал ребёнка» посчитан по СОБСТВЕННОМУ полю `players.branch` (без
// загрузки группы). Именно так было в маршруте /coach/player-group:
//
//     const playerBranch = relId(player.branch)      // ← собственный филиал
//     const targetBranch = relId(targetGroup.branch)
//     if (!isFullOwner(user) && targetBranch !== playerBranch) return 403
//
// У ребёнка, уже состоящего в группе, `players.branch` ПУСТ (поле нужно только
// безгрупповым — так оно и описано в коллекции). Поэтому сравнение с филиалом
// целевой группы было истинно ВСЕГДА ⇒ 403: перевести ребёнка в группу мог только
// владелец сети, а тренер и админ филиала — нет.
//
// Приёмка мутационная: вернуть в любой файл свою копию правила (посчитать
// «филиал ребёнка» по `players.branch` и сравнить его с чужим филиалом) — этот тест
// обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'playerBranch.gates.test.ts'
const CANON = 'lib/playerBranch.ts'
const MOVE_CANON = 'lib/playerGroupMove.ts'
const MOVE_ROUTE = 'app/(frontend)/coach/player-group/route.ts'

/** Места, которые ДОЛЖНЫ считать «филиал ребёнка» по канону. */
const CONSUMERS = [
  'hooks/stampSubscription.ts',
  'lib/auth/invite.ts',
  'lib/paymentBranch.ts',
  'app/(frontend)/auth/invite/route.ts',
  'app/(frontend)/coach/payments/player/[id]/page.tsx',
  'app/(frontend)/coach/player-group/route.ts',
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
 * Комментарии вырезаются ДО проверки: гейт ищет КОД, а не упоминание правила в
 * тексте (описание дефекта в комментарии — не сам дефект). Ложное срабатывание хуже
 * отсутствия гейта (правило репозитория).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Копия правила в форме, которую гейт canonRules раньше не видел: «филиал ребёнка»
 * посчитан по СОБСТВЕННОМУ полю `players.branch` — и СРАВНЕН с чужим филиалом.
 *
 * Ловится по СОЧЕТАНИЮ двух признаков:
 *   • присваивание `const <имя> = relId(player.branch)` (собственный филиал);
 *   • сравнение `<имя>` с чем-то через `===`/`!==` (использование как «филиал
 *     ребёнка» в границе).
 *
 * Второй признак нужен, чтобы не цеплять законные чтения СОБСТВЕННОГО поля
 * (например, заполнение пустого `players.branch` при склейке заявки с ребёнком) —
 * там поле берут как поле, а не как «филиал ребёнка по правилу».
 */
const hasSelfBranchCompare = (code: string): boolean => {
  const re = /relId\s*\(\s*(?:player|child|pl)\w*\s*\.\s*branch\s*\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    // Куда это значение попало: прямое присваивание или деструктуризация.
    const before = code.slice(Math.max(0, match.index - 100), match.index)
    const name =
      /(?:const|let)\s+(\w+)\s*=\s*[^;]{0,80}$/.exec(before)?.[1] ??
      /\{\s*\w+\s*:\s*(\w+)\s*\}\s*=\s*[^;]{0,80}$/.exec(before)?.[1]
    if (!name || !/branch/i.test(name)) continue
    // Значение используется как «филиал ребёнка» в сравнении с чужим филиалом
    // (слева или справа от оператора).
    const cmp = new RegExp(`(?:===|!==)\\s*\\b${name}\\b|\\b${name}\\b\\s*(?:===|!==)`)
    if (cmp.test(code)) return true
  }
  return false
}

describe('канон «филиал ребёнка» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/playerBranch.ts', () => {
    // Строки-имени пишем БЕЗ «export const <имя>»: гейт lib/canonRules.gates.test.ts
    // ищет определение правила по этой форме во всех файлах (включая тестовые) —
    // и такой литерал в тесте сочёл бы за копию правила.
    const code = read(CANON)
    expect(code).toContain('playerBranchId')
    expect(code).toContain('resolvePlayerBranch')
  })

  it.each(CONSUMERS)('$file читает правило только из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: «филиал ребёнка» считается не из канона`).toContain('playerBranch')
  })

  it('своей копии правила («филиал ребёнка по СОБСТВЕННОМУ полю») в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel, code }) => rel !== CANON && hasSelfBranchCompare(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('канон перевода ребёнка в группу — на месте, и маршрут читает его', () => {
    const canon = read(MOVE_CANON)
    expect(canon).toContain('export const canTargetGroup')
    expect(canon).toContain('export const canMoveAcrossBranch')
    const route = stripComments(read(MOVE_ROUTE))
    expect(route).toContain('from \'@/lib/playerGroupMove\'')
    expect(route).toContain('canTargetGroup')
    expect(route).toContain('canMoveAcrossBranch')
    // Филиал ребёнка — из канона, а не из собственного поля.
    expect(route).toContain('resolvePlayerBranch')
    expect(route).not.toMatch(/relId\s*\(\s*player\.branch\s*\)/)
  })

  it('маршрут перевода читает целевую группу ОДИН раз и с disableErrors', () => {
    // Раньше группа читалась дважды, и первое чтение шло без disableErrors и вне
    // try/catch: «нет такой группы» давало необработанное исключение Payload —
    // 500 без строки в журнале.
    const route = stripComments(read(MOVE_ROUTE))
    const reads = route.match(/findByID\(\s*\{\s*collection:\s*'groups'/g) ?? []
    expect(reads).toHaveLength(1)
    const groupRead = route.slice(route.indexOf("collection: 'groups'"))
    expect(groupRead.slice(0, groupRead.indexOf('})'))).toContain('disableErrors: true')
  })
})
