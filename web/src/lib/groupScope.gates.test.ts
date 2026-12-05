import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «группа в скоупе персонала — одно правило И одна форма сравнения» (ADR-0011).
//
// Правило «эта группа — в скоупе этого персонала?» было написано в ЧЕТЫРЁХ местах,
// и формы сравнения id'ов разошлись:
//
//   • access/byGroup.ts (createInOwnGroup) — `scope.groups.some((id) =>
//     String(id) === String(groupId))`;
//   • lib/groupScope.ts (staffCanManageGroup) — тот же `String()`-сравнение;
//   • lib/coverage.ts (coachCanSeeSession) — `scope.groups.includes(relId(...))`
//     (СТРОГОЕ сравнение);
//   • hooks/guardTopicGroup.ts — `staff.groups.includes(id)` (СТРОГОЕ).
//
// Канон id'ов проекта (lib/relId.ts) говорит прямо: «Сравнение id'ов в проекте —
// числовое, поэтому разные представления одного id не должны выглядеть как разные
// значения». Две копии это учитывали, две — нет. И разошлись они так, что строгие
// копии стоят в РЕШЕНИЯХ ЗАПИСИ (создание темы чата, экран coverage), а
// нормализованные — в разрешении записи (access/byGroup.ts, lib/groupScope.ts).
// Родственный канон выбора цели чата (lib/chatTopicScope.ts) считал в
// нормализованной форме — то есть две половины ОДНОГО правила считали по-разному,
// и при id, пришедшем строкой, выбор проходил, а тема не заводилась.
//
// Приёмка мутационная: вернуть копию правила (своё членство в списке групп или
// строгое `includes`) — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'groupScope.gates.test.ts'
const CANON = 'lib/groupScope.ts'

/** Места, которые обязаны читать правило из канона. */
const CONSUMERS = [
  'access/byGroup.ts',
  'hooks/guardTopicGroup.ts',
  'lib/coverage.ts',
  CANON,
]

/**
 * Место, где выбирают ЦЕЛЬ (не гейт записи): сравнение id'ов — по канону id'ов
 * (lib/relId.ts, sameId), а не своей формой.
 */
const ID_CANON_CONSUMERS = ['lib/chatTopicScope.ts']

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

/** Тело вызова по скобкам: от открывающей до парной закрывающей. */
const balanced = (code: string, openIndex: number): string | null => {
  if (code[openIndex] !== '(') return null
  let depth = 0
  for (let i = openIndex; i < code.length; i++) {
    if (code[i] === '(') depth++
    else if (code[i] === ')') {
      depth--
      if (depth === 0) return code.slice(openIndex, i + 1)
    }
  }
  return null
}

/**
 * Своя копия правила: членство в списке групп, посчитанное мимо канона.
 *
 * Две формы копии:
 *   • СТРОГАЯ — `scope.groups.includes(...)`: сравнение без канона id'ов, и 6 ≠ '6';
 *   • НОРМАЛИЗОВАННАЯ, но мимо канона — `scope.groups.some(...)`, где сравнение
 *     сделано своим способом (не через `sameId`).
 */
const hasOwnScopeGroupTest = (code: string): boolean => {
  if (/\.groups\s*\.\s*includes\s*\(/.test(code)) return true
  const re = /\.groups\s*\.\s*some\s*\(/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const args = balanced(code, code.indexOf('(', match.index))
    if (!args) return true
    if (!/sameId\s*\(/.test(args)) return true
  }
  return false
}

describe('канон «группа в скоупе персонала» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/groupScope.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const scopeHasGroup')
    expect(code).toContain('export const staffCanManageGroup')
  })

  it('правило определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /export const scopeHasGroup\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(CONSUMERS)('$file читает правило только из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: «группа в скоупе персонала» считается не из канона`).toMatch(
      /scopeHasGroup/,
    )
  })

  it.each(ID_CANON_CONSUMERS)('$file сравнивает id по канону id\'ов', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: сравнение id'ов мимо канона`).toMatch(/sameId/)
    // Прежняя форма: `map(String).includes(String(...))` — та же по смыслу, но
    // записанная своим способом (и потому разошедшаяся с гейтом записи).
    expect(code, `${file}: своя форма сравнения id'ов`).not.toMatch(
      /\.groups\s*\.\s*map\s*\(\s*String\s*\)/,
    )
  })

  it('своей копии правила («членство в списке групп») в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => hasOwnScopeGroupTest(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('сравнение id\'ов — по канону id\'ов (lib/relId.ts, sameId)', () => {
    const code = read('lib/relId.ts')
    expect(code).toContain('export const sameId')
    // Канон id'ов прямо говорит: сравнение числовое, разные представления одного id
    // не должны выглядеть как разные значения. Значит, и правило скоупа обязано
    // считаться по этому канону.
    expect(code).toMatch(/числовое/)
  })
})
