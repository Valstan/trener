import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «чьи это дети — одно правило» (ADR-0011: правило — в одном месте).
//
// Правило «чьи это дети» (lib/ownChildren.ts) — это ДВА условия на одном поле
// `players`: дети РОДИТЕЛЯ (`players.parent` = родитель) и своя запись РЕБЁНКА
// (`players.account` = аккаунт ребёнка).
//
// Правило было написано в ДЕСЯТИ местах, и копии разошлись по ЛИМИТУ (1 / 100 /
// 1000 / без лимита) и по флагу `pagination` (три копии оставили его по умолчанию —
// лишний COUNT-запрос на каждом вызове). Копия — источник молчаливого отказа:
// «мои дети» в одном месте могли означать первые 100, а в другом — все.
//
// Приёмка мутационная: вернуть в любой файл СВОЮ копию условия —
//   • `payload.find({ collection: 'players', where: … parent … })`;
//   • `payload.find({ collection: 'players', where: … account … })`;
//   • литерал `{ parent: { equals: … } }` / `{ account: { equals: … } }` в
//     access-скоупе коллекции `players`;
// этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'ownChildren.gates.test.ts'
const CANON = 'lib/ownChildren.ts'

/** Потребители канона: правило обязано читаться ИМ. */
const CONSUMERS = [
  'access/roles.ts',
  'collections/Players.ts',
  'collections/Subscriptions.ts',
  'lib/paymentBranch.ts',
  'lib/consentGate.ts',
  'app/(frontend)/auth/consent/route.ts',
  'app/(frontend)/onboarding/consent/page.tsx',
  'app/(frontend)/parent/page.tsx',
  'app/(frontend)/parent/schedule/page.tsx',
  'app/(frontend)/parent/ask/page.tsx',
  'app/(frontend)/parent/question/route.ts',
  'app/(frontend)/coach/payment-chats/[id]/page.tsx',
  'app/(frontend)/account/child-request/respond/route.ts',
  'app/(frontend)/account/child-account/route.ts',
  'scripts/export-data-subject.ts',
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
 * Копия правила в форме «служебный find/count по детям с условием по родителю».
 *
 * Ловится по СОЧЕТАНИЮ двух признаков в пределах ОДНОГО вызова:
 *   • `collection: 'players'`;
 *   • аргумент `where` — объект-литерал, упоминающий поле `parent` или `account`.
 *
 * Условие вырезается по парным скобкам из ТЕЛА аргументов вызова: иначе в окно попадал
 * бы хвост вызова (например, `data: { parent: … }` у ЗАПИСИ ребёнка — это другая ось).
 * Литералом считается только `{ … }` сразу после `where:`: вызов канона
 * (`where: ownChildrenWhere(id)`) копией НЕ является.
 */
const hasPlayersRelationCopy = (code: string): boolean => {
  const re = /collection:\s*'players'/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    // Тело аргументов вызова: открывающая `{` перед `collection:` и её парная закрывающая.
    const argsStart = code.lastIndexOf('{', match.index)
    if (argsStart === -1) continue
    const args = balanced(code, argsStart)
    if (!args) continue
    const whereAt = args.indexOf('where:')
    if (whereAt === -1) continue
    // После `where:` — только объект-литерал; вызов канона пропускаем.
    const rest = args.slice(whereAt + 'where:'.length).trimStart()
    if (!rest.startsWith('{')) continue
    const value = balanced(args, whereAt + 'where:'.length)
    if (!value) continue
    if (/(^|[^\w])parent\s*:/.test(value) || /(^|[^\w])account\s*:/.test(value)) return true
  }
  return false
}

/** Значение объекта/массива после позиции: по парным скобкам. */
const balanced = (code: string, from: number): string | null => {
  const start = code.indexOf('{', from)
  if (start === -1) return null
  let depth = 0
  for (let i = start; i < code.length; i++) {
    if (code[i] === '{') depth++
    else if (code[i] === '}') {
      depth--
      if (depth === 0) return code.slice(start, i + 1)
    }
  }
  return null
}

describe('канон «чьи это дети» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/ownChildren.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const ownChildrenWhere')
    expect(code).toContain('export const childAccountWhere')
    expect(code).toContain('export const ownChildren')
    expect(code).toContain('export const childOwnRecord')
  })

  it.each(CONSUMERS)('$file читает правило только из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: «чьи это дети» считается не из канона`).toMatch(/ownChildren/)
  })

  it('своей копии правила («find по детям с условием по родителю») в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel, code }) => rel !== CANON)
      .filter(({ code }) => hasPlayersRelationCopy(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('access-скоуп коллекции «дети» читает канон, а не свой литерал', () => {
    // Форма Where: `return { parent: { equals: user.id } }` в access-скоупе детей —
    // это та же копия правила, только без служебного find'а.
    const code = stripComments(read('collections/Players.ts'))
    expect(code).toContain('ownChildrenWhere')
    expect(code).toContain('childAccountWhere')
    expect(code).not.toMatch(/parent\s*:\s*\{\s*equals/)
    expect(code).not.toMatch(/account\s*:\s*\{\s*equals/)
  })

  it('лимит выборки задаёт вызывающий, а не зашит в канон', () => {
    // Канон не навязывает единый предел: у каждого места своя задача (согласие —
//    сотня, группы родителя — тысяча). Навязывание изменило бы поведение.
    const code = read(CANON)
    const ownChildrenBody = code.slice(
      code.indexOf('export const ownChildren'),
      code.indexOf('export const childOwnRecord'),
    )
    expect(ownChildrenBody).toMatch(/limit\?: number/)
    expect(ownChildrenBody).not.toMatch(/limit:\s*\d+/)
    // А вот «своя запись ребёнка» — одна строка (поле account — unique), и тут
    // предел зашит осознанно.
    const childBody = code.slice(code.indexOf('export const childOwnRecord'))
    expect(childBody).toMatch(/limit:\s*1/)
  })
})
