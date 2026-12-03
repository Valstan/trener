import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «тело JSON-запроса читается одним правилом» (ADR-0011: правило — в одном месте).
//
// Класс дефекта: правило «прочитать тело запроса» было написано в ТРЁХ формах и в
// ТРИДЦАТИ СЕМИ маршрутах — своими словами в каждом:
//   • `try { const body = (await req.json()) as … } catch { /* ниже 400 */ }`;
//   • `const body = (await req.json().catch(() => null)) as … | null`;
//   • `let raw: unknown = null; try { raw = await req.json() } catch {}`.
//
// Копии разошлись по ГЛАВНОМУ. Тело `null` — ВАЛИДНЫЙ JSON: `JSON.parse('null')`
// не бросает исключение. Маршрут, который разыменовывает разобранное тело без
// проверки, на таком теле падал TypeError'ом — клиент получал 500 (с записью в
// журнал) вместо 400 «плохой ввод». Таких маршрутов было ПЯТЬ:
//   • POST /chat/read          — `((await req.json()) as …).topicId`;
//   • POST /coach/match        — `const { groupId } = parsed`;
//   • POST /coach/match/result — `const { matchId } = parsed`;
//   • POST /coach/payment      — `parsed.playerId`;
//   • POST /coach/import/run   — `body.branchId`.
//
// Теперь тело читает канон (web/src/lib/requestBody.ts): битое тело и тело, которое
// не объект, — пустой объект. Маршрут получает объект и разыменовывает его безопасно.
//
// Приёмка мутационная: вернуть в любой маршрут своё `req.json()` (в любой из трёх
// форм) — этот тест обязан покраснеть. И наоборот: сломать нормализацию в самом
// каноне (вернуть разобранное как есть) — тоже краснеет.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const CANON = 'lib/requestBody.ts'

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

const read = (relPath: string): string => readFileSync(`${SRC}/${relPath}`, 'utf8')

/**
 * Комментарии вырезаются ДО проверки: гейт ищет КОД, а не упоминание правила
 * в тексте (описание дефекта в комментарии — не сам дефект).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** Маршруты — серверные обработчики запросов. */
const routes = (): { rel: string; code: string }[] =>
  walk(join(SRC, 'app'))
    .filter((file) => file.endsWith('route.ts') && !file.endsWith('.test.ts'))
    .map((file) => ({ rel: rel(file), code: readFileSync(file, 'utf8') }))

/**
 * Чтение тела ВХОДЯЩЕГО запроса.
 *
 * Именно `req`/`request` — объект входящего Request. `res.json()` (разбор ответа
 * fetch) — ДРУГОЕ правило, оно к телу запроса отношения не имеет и остаётся как
 * было.
 */
const INLINE_BODY_READ = /\b(?:req|request)\s*\.\s*json\s*\(/

describe('канон чтения тела запроса (ADR-0011)', () => {
  it('канон на месте: web/src/lib/requestBody.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const readJsonBody')
  })

  it('канон живой: не-объектное тело приводится к пустому объекту', () => {
    // Если канон начнёт отдавать разобранное как есть, тело `null` снова станет
    // `null` — и пять маршрутов снова упадут TypeError'ом. Гейт на живой канон.
    const code = stripComments(read(CANON))
    expect(code).toMatch(/parsed\s*===\s*null/)
    expect(code).toMatch(/Array\.isArray\s*\(\s*parsed\s*\)/)
    expect(code).toMatch(/typeof\s+parsed\s*!==\s*'object'/)
  })

  it('маршрут не читает тело сам — только через канон', () => {
    const offenders = routes()
      .filter(({ code }) => INLINE_BODY_READ.test(stripComments(code)))
      .map(({ rel: r }) => r)
    expect(offenders).toEqual([])
  })

  it('в маршрутах, которые читают тело, стоит вызов канона', () => {
    // Область гейта не пустая: без этого проверка «маршрут не читает тело сам»
    // была бы зелёной вмиг и ни о чём бы не говорила.
    const users = routes()
      .filter(({ code }) => stripComments(code).includes('readJsonBody'))
      .map(({ rel: r }) => r)
    expect(users.length).toBeGreaterThan(10)
  })

  it('канон не разбирает поля — это дело маршрута', () => {
    // Канон отвечает ровно за одно: «тело — объект с полями». Разбор полей у
    // маршрутов разный (формы, лимиты, смысловые проверки), и общий разбор
    // изменил бы поведение.
    const code = stripComments(read(CANON))
    expect(code).not.toMatch(/export const \w*(?:parse|read)\w*(?:Email|Token|Role|Id)\b/)
  })
})
