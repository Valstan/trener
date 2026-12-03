import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «правило разбора клиентского ввода — в одном месте» (ADR-0011: правило —
// в одном месте; промт КАРМАНА #965).
//
// Класс дефекта. Правило «пришёл ли от клиента корректный идентификатор» было
// написано примерно в ТРИДЦАТИ местах и в ЧЕТЫРЁХ формах:
//
//   • `const id = Number(x)` + `Number.isInteger(id)` — самая частая. Но
//     `Number('')` = 0, `Number(null)` = 0, `Number(true)` = 1, `Number([5])` = 5,
//     `Number('1e3')` = 1000: «целое» по этой форме — не то же самое, что
//     «идентификатор»;
//   • `Number.isInteger(x)` без проверки положительности — 0 и минус проходили;
//   • `Number.isFinite(x)` — ещё слабее: дробные (1.5) и «1e3» (= 1000);
//   • `typeof x === 'number'` — без целочисленности и положительности.
//
// Расхождение было не косметическим: ОДИН И ТОТ ЖЕ мусорный ввод давал разные
// ответы — 400 в девяти маршрутах, 404 («записи нет») ещё в трёх и 403 («не твоя»)
// в платёжном диалоге. Клиентский мусор выглядел то как «плохой ввод», то как
// «записи нет», то как «доступ запрещён» — в зависимости от того, в какой маршрут
// клиент попал.
//
// КАНОН (lib/clientInput.ts): `parseIdParam` — положительное целое (число или строка
// из цифр), `parseMonthParam` — месяц «YYYY-MM» с номером 01..12. Читают их все.
//
// ОБЛАСТЬ ГЕЙТА — серверный код (web/src/**). Клиентские компоненты ('use client')
// исключены НАМЕРЕННО: там `Number(event.target.value)` — это чтение значения
// СВОЕГО же <select> (option'ы приходят с сервера), а проверку настоящего ввода
// делает сервер в маршруте (там — канон). Та же граница, что в гейте молчаливых
// ошибок (lib/silentErrors.gates.test.ts).
//
// Приёмка мутационная: вернуть в любой серверный файл старую форму
// (`const id = Number(x)` + `Number.isInteger(id)` или `typeof id !== 'number'`)
// — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'clientInput.gates.test.ts'
const CANON_HOME = 'lib/clientInput.ts'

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

/** Клиентский компонент — с директивой 'use client' в первых строках. */
const isClientComponent = (code: string): boolean => {
  const head = code.replace(/^\s*\/\/[^\n]*\n/gm, '').trimStart()
  return head.startsWith("'use client'") || head.startsWith('"use client"')
}

/**
 * Комментарии вырезаются ДО проверки: иначе гейт цепляет исторические упоминания
 * (описание дефекта в комментарии — не сам дефект).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** Продакшн-исходники серверного кода: без тестов, без клиентских компонентов. */
const serverSources = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))
    .filter(({ code }) => !isClientComponent(code))

/**
 * Имя, похожее на идентификатор: `id`, `playerId`, `groupId`, `threadId`…
 *
 * Имена вроде `goals` или `n` сюда не попадают: у них другое правило (счёт матча,
 * разбор связи), и оно живёт в своём каноне.
 */
const isIdLike = (name: string): boolean => name === 'id' || /[a-z0-9]Id$/.test(name)

describe('правило разбора клиентского ввода — в одном месте (ADR-0011)', () => {
  it('инлайновой копии правила нет: идентификатор не приводится к числу на месте', () => {
    const offenders: string[] = []
    for (const { rel, code } of serverSources()) {
      if (rel === CANON_HOME) continue // сам канон — эталон
      const stripped = stripComments(code)

      // Форма 1: `const id = Number(x)` / `parseInt(x)` / `parseFloat(x)`.
      const coerced = /(?:const|let)\s+(\w+)\s*=\s*(?:Number|parseInt|parseFloat)\s*\(/g
      let m: RegExpExecArray | null
      while ((m = coerced.exec(stripped)) !== null) {
        if (isIdLike(m[1])) offenders.push(`${rel}: приведение к числу (${m[1]})`)
      }

      // Форма 2: своя проверка целочисленности идентификатора.
      const integerCheck = /Number\.is(?:Integer|Finite)\(\s*(\w+)\s*\)/g
      while ((m = integerCheck.exec(stripped)) !== null) {
        if (isIdLike(m[1])) offenders.push(`${rel}: проверка целочисленности (${m[1]})`)
      }

      // Форма 3: своя проверка типа идентификатора (`typeof id !== 'number'`).
      // Поле объекта (`typeof body.id`) сюда не попадает — там сужение типа, а не
      // правило разбора идентификатора.
      const typeCheck = /typeof\s+(\w+)\s*!==?\s*'number'/g
      while ((m = typeCheck.exec(stripped)) !== null) {
        if (isIdLike(m[1])) offenders.push(`${rel}: проверка типа (${m[1]})`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('канон жив: положительное целое — единственный принимаемый идентификатор', () => {
    const code = readFileSync(join(SRC, 'lib', 'clientInput.ts'), 'utf8')
    expect(code).toMatch(/export const parseIdParam/)
    expect(code).toMatch(/export const parseIdNumber/)
    expect(code).toMatch(/export const parseMonthParam/)
    // Признак канона: положительное целое, а не «просто целое».
    expect(code).toMatch(/Number\.isSafeInteger\(/)
    expect(code).toMatch(/> 0/)
    // Неявное приведение JS к числу внутри канона не применяется: строка обязана
    // быть ИЗ ЦИФР (иначе '  ' и '1e3' снова стали бы идентификаторами).
    expect(code).toMatch(/DIGITS_ONLY/)
  })

  it('канон читают потребители, и их достаточно много', () => {
    // Страховка от «канон есть, а читает его один файл»: правило без потребителей
    // — это не канон, а забытый модуль.
    const consumers = serverSources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /parseIdParam|parseIdNumber/.test(code))
      .map(({ rel }) => rel)
    expect(consumers.length).toBeGreaterThanOrEqual(20)
    expect(consumers).not.toContain(CANON_HOME)
  })

  it('область гейта не схлопнулась в ноль (страховка на «гейт перестал смотреть»)', () => {
    // Если обход перестанет видеть серверный код (переезд папки, смена расширения),
    // гейт обязан краснеть, а не молча зеленеть.
    expect(serverSources().length).toBeGreaterThanOrEqual(80)
  })
})
