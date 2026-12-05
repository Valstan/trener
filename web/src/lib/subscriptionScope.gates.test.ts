import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it, vi } from 'vitest'

import { Subscriptions } from '@/collections/Subscriptions'

// Гейт «какие абонементы видит админ филиала — одно правило» (ADR-0011).
//
// Правило (lib/subscriptionScope.ts) — ДВА набора записей: дети ЕГО филиала
// (канон «дети филиала», lib/branchChildren.ts) ИЛИ денорм «филиал на момент
// оплаты» (`subscriptions.branch`): платёж, записанный его филиалом, остаётся его
// даже после того, как ребёнка перевели в другую группу или в другой филиал.
//
// Раньше правило было написано в ДВУХ местах одной коллекции — read- и
// create-доступах `subscriptions` — и копии разошлись: в ЗАПИСИ ветка «филиал на
// момент оплаты» оставалась, в ЧТЕНИИ `if (!ids.length) return false` отбрасывал её
// целиком. Расхождение не выглядело ошибкой, а стоило тихой потери: админ филиала,
// у которого не осталось ни одного ребёнка, переставал видеть ВСЕ абонементы своего
// филиала — включая те, что записал он сам.
//
// Приёмка мутационная:
//   • вернуть в `collections/Subscriptions.ts` свою копию правила (свой Where с
//     `player: { in: … }` и `branch: { equals: … }`, свой вызов branchChildrenIds /
//     branchGroupIds) — тест обязан покраснеть;
//   • вернуть в read-доступе ранний выход `return false` при пустом списке детей —
//     тест обязан покраснеть;
//   • развести read- и create-доступы (например, убрать денорм-ветку из одного) —
//     тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'subscriptionScope.gates.test.ts'
const CANON = 'lib/subscriptionScope.ts'
const CONSUMER = 'collections/Subscriptions.ts'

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
 * тексте (описание дефекта в комментарии — не сам дефект).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Своя копия правила — ОДИН Where, в котором обе ветви стоят рядом: дети
 * (`player: { in: … }`) ИЛИ платежи своего филиала (`branch: { equals: … }`).
 *
 * По одной ветви копии не видно: `player: { in: … }` отдельно — это скоуп
 * родителя («абонементы своих детей»), а `branch: { equals: … }` отдельно — скоуп
 * филиала у другой коллекции (группы, платёжные диалоги, staff). Вместе, в одном
 * `or`, это ровно правило «какие абонементы видит админ филиала».
 */
const hasSubscriptionScopeCopy = (code: string): boolean => {
  const re = /or\s*:\s*\[/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const start = code.indexOf('[', match.index)
    const block = balanced(code, start, '[', ']')
    if (!block) continue
    const hasChildren = /player\s*:\s*\{\s*in\s*:/.test(block)
    const hasBranch = /branch\s*:\s*\{\s*equals\s*:/.test(block)
    if (hasChildren && hasBranch) return true
  }
  return false
}

/** Блок от открывающей скобки до парной закрывающей. */
const balanced = (code: string, from: number, open: string, close: string): string | null => {
  const start = code.indexOf(open, from)
  if (start === -1) return null
  let depth = 0
  for (let i = start; i < code.length; i++) {
    if (code[i] === open) depth++
    else if (code[i] === close) {
      depth--
      if (depth === 0) return code.slice(start, i + 1)
    }
  }
  return null
}

/** Access-функция коллекции — вызывается как есть в Payload. */
type AccessFn = (args: { req: unknown }) => Promise<unknown>

/** Доступ коллекции по имени — с внятной ошибкой, если его нет. */
const accessOf = (kind: 'read' | 'create'): AccessFn => {
  const access = Subscriptions.access?.[kind]
  if (!access) throw new Error(`у коллекции subscriptions нет доступа ${kind}`)
  return access as AccessFn
}

/** Подделка базы: группы филиала + дети филиала. */
const fakePayload = (children: { id: number }[]) =>
  vi.fn(async ({ collection }: { collection: string }) =>
    collection === 'groups' ? { docs: [{ id: 10 }] } : { docs: children },
  )

const adminReq = (find: ReturnType<typeof fakePayload>) => ({
  user: { id: 4, roles: ['admin'], branch: 3 },
  payload: { find },
})

describe('канон «какие абонементы видит админ филиала» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/subscriptionScope.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const branchSubscriptionWhere')
    expect(code).toContain('export const branchSubscriptionScope')
  })

  it('коллекция абонементов читает правило из канона, а не пишет своё', () => {
    const code = stripComments(read(CONSUMER))
    expect(code).toContain('branchSubscriptionScope')
    // Своя копия правила: свои запросы детей филиала и свой Where.
    expect(code).not.toMatch(/branchChildrenIds/)
    expect(code).not.toMatch(/branchGroupIds/)
    expect(code).not.toMatch(/branch\s*:\s*\{\s*equals/)
  })

  it('своей копии правила в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => hasSubscriptionScopeCopy(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('read-скоуп и write-скоуп админа филиала совпадают', async () => {
    const find = fakePayload([{ id: 20 }, { id: 21 }])
    const req = adminReq(find)

    const read = await accessOf('read')({ req })
    const create = await accessOf('create')({ req })

    expect(read).toEqual(create)
    expect(read).toEqual({
      or: [{ player: { in: [20, 21] } }, { branch: { equals: 3 } }],
    })
  })

  it('админ филиала без детей не теряет платежи своего филиала', async () => {
    // Регресс: ранний `return false` в read-доступе отдавал админу филиала пустоту
    // вместе с его собственной историей платежей.
    const find = fakePayload([])
    const req = adminReq(find)

    const read = await accessOf('read')({ req })
    expect(read).not.toBe(false)
    expect(read).toEqual({ or: [{ branch: { equals: 3 } }] })
  })
})
