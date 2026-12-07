import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «правило „заполненная связь“ — в одном месте» (ADR-0011: одно правило — одно место).
//
// Класс дефекта: правило «связь заполнена (пришёл документ) или пришёл id» было
// написано в СЕМИ местах — своими словами, и в ТРЁХ формах:
//
//   • `typeof x === 'object' && x !== null` — lib/auth/invite.ts (×2),
//     lib/playerBranch.ts;
//   • `x && typeof x === 'object'` — coach/payment-chats/[id]/page.tsx (×3);
//   • `typeof x === 'object' ? x.name : …` — coach/payment-chats/page.tsx.
//
// Расхождение было не в ответе, а в ЗАЩИТЕ: `typeof null === 'object'` — правда.
// Форма без `&& x !== null` на пустой связи выбирала ветку «заполнено» и читала
// `null.name` — TypeError на весь экран. Плюс правило надо было искать в семи
// файлах, и новая копия легко могла унаследовать не ту форму.
//
// Теперь правило одно — web/src/lib/relObject.ts (`relObject`), его читают все
// семь мест. Гейт краснеет на возврат копии.
//
// ЛОВИТСЯ ТОЛЬКО ПОЛОЖИТЕЛЬНАЯ ПРОВЕРКА (`typeof … === 'object'`): отрицательная
// (`typeof … !== 'object'`) в проекте — это проверка ВВОДА (тело запроса, id в
// JSON), а не связи, и её гейт не трогает.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'relObject.gates.test.ts'
const CANON = 'lib/relObject.ts'

/**
 * Места, где `typeof … === 'object'` — НЕ разбор связи. Каждое — с причиной.
 *
 * Второе место (`coach/session/route.ts`) — проверка ТЕЛА запроса: `occurrences`
 * приходит из JSON, а не из связи Payload. Список закрытый и короткий: новое
 * `typeof … === 'object'` без причины — красный гейт, а не молчаливая копия.
 */
const ALLOWED = [
  'lib/relId.ts', // канон разбора relationship-id: `typeof v === 'object' && 'id' in v`
  'app/(frontend)/coach/session/route.ts', // тело запроса (occurrences), не связь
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
 * Комментарии вырезаются: описание дефекта в комментарии — не сам дефект.
 * Ложное срабатывание хуже отсутствия гейта.
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Свой разбор заполненной связи: положительная проверка `typeof … === 'object'`.
 *
 * `(?<![!=])` — важно: без него `!== 'object'` (проверка ввода) содержала бы
 * подстроку `===` и попадала бы в гейт.
 */
const hasInlineRelationObjectParse = (code: string): boolean =>
  /typeof\s+[\w.]+\s*(?<![!=])===\s*'object'/.test(code)

/**
 * Места, которые ДОЛЖНЫ читать правило из канона.
 *
 * Список — по факту разбора семи копий (см. шапку). Если правило где-то нужно
 * ещё, место добавляется сюда: гейт тогда требует от него канон, а не молчит.
 */
const CONSUMERS = [
  'lib/auth/invite.ts',
  'lib/playerBranch.ts',
  'app/(frontend)/coach/payment-chats/page.tsx',
  'app/(frontend)/coach/payment-chats/[id]/page.tsx',
  'app/(frontend)/coach/requests/page.tsx',
  'app/(frontend)/account/page.tsx',
]

describe('канон «заполненная связь или null» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/relObject.ts', () => {
    expect(read(CANON)).toMatch(/export\s+const\s+relObject\b/)
  })

  it('правило определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /export\s+const\s+relObject\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('своего разбора заполненной связи (typeof … === \'object\') в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => !ALLOWED.includes(rel))
      .filter(({ code }) => hasInlineRelationObjectParse(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(CONSUMERS)('$file читает правило из канона', (file) => {
    const code = stripComments(read(file))
    // Вызов с необязательным дженериком: `relObject<{ name?: string | null }>(x)`.
    expect(code, `${file}: заполненная связь разбирается мимо канона`).toMatch(
      /\brelObject\b\s*(?:<[\s\S]{0,200}?>)?\s*\(/,
    )
    expect(code, `${file}: канон не импортирован`).toMatch(/from\s+'[^']*relObject'/)
  })

  it('в списке исключений каждое место — с причиной, и список короткий', () => {
    // Список исключений — не «свалка»: он маленький и каждая строка объяснена.
    expect(ALLOWED.length).toBeLessThanOrEqual(4)
    for (const rel of ALLOWED) {
      expect(read(rel), `${rel}: исключение из гейта`).toBeTruthy()
    }
  })
})
