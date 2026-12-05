import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «логин ребёнка — одно правило для записи и входа» (ADR-0011).
//
// Правило «логин ребёнка» (форма, строчные, синтетический адрес, поиск ребёнка по
// логину) было написано в ТРЁХ местах, и все три разошлись:
//
//   • ЗАПИСЬ из приложения (app/(frontend)/account/child-account/route.ts) —
//     `trim().toLowerCase()` + СВОЙ regex формы `/^[a-z0-9._-]{3,32}$/` + синтетический
//     адрес, собранный строкой прямо в маршруте;
//   • ЗАПИСЬ владельцем (collections/Users.ts, поле users.login) — правила НЕ было:
//     владелец пишет логин в админке как есть;
//   • ЧТЕНИЕ при входе (app/(frontend)/auth/password-login/route.ts) — развилка
//     «адрес или логин ребёнка» по наличию «@».
//
// Что из этого вышло (дефекты):
//   1. Развилка по «@» ломала детский вход с «@» в логине: идентификатор уходил в
//      адресную ветку, до таблицы логинов не доходил, ребёнок не мог войти вообще.
//   2. Регистр: запись из приложения приводила логин к строчным, запись в админке —
//      нет, а чтение всегда искало строчные ⇒ логин владельца с заглавной («Ivan»)
//      не находился НИКОГДА: ребёнок заперт в аккаунте без внятной причины.
//   3. Синтетический адрес не обновлялся при смене логина: адрес оставался по старому
//      логину, а повторное занятие старого логина роняло запись по уникальности
//      users.email — родитель получал «{ ok: false }» без причины.
//
// Приёмка мутационная: вернуть копию правила (свой regex формы, свой синтетический
// адрес, свой запрос «ребёнок по логину», обойти нормализацию при записи) — этот
// тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'childLogin.gates.test.ts'
const CANON = 'lib/childLogin.ts'

/**
 * Места, которые обязаны читать правило из канона, и вызов, который это доказывает.
 *
 * Проверяется ИМЕНО ВЫЗОВ (`имя(`), а не присутствие имени: иначе гейт проходил бы
 * с ПРОСТО ИМПОРТИРОВАННЫМ, но не вызванным каноном — а это ровно то состояние, в
 * котором правило снова разъезжается (в нити #1374 гейт ловил только regex-литерал,
 * и копия правила в другом синтаксисе проходила мимо).
 */
const CONSUMERS: { file: string; call: RegExp }[] = [
  { file: 'app/(frontend)/account/child-account/route.ts', call: /parseChildLogin\s*\(/ },
  { file: 'app/(frontend)/auth/password-login/route.ts', call: /childLoginAccountWhere\s*\(/ },
  { file: 'hooks/childLoginOnWrite.ts', call: /normalizeChildLogin\s*\(/ },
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

describe('канон «логин ребёнка» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/childLogin.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const parseChildLogin')
    expect(code).toContain('export const normalizeChildLogin')
    expect(code).toContain('export const childLoginEmail')
    expect(code).toContain('export const isChildLoginEmail')
    expect(code).toContain('export const childLoginAccountWhere')
  })

  it('правило определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /export const (parseChildLogin|normalizeChildLogin|childLoginEmail|isChildLoginEmail|childLoginAccountWhere)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(CONSUMERS)('$file ВЫЗЫВАЕТ правило канона (а не просто импортирует)', ({ file, call }) => {
    const code = stripComments(read(file))
    expect(code, `${file}: «логин ребёнка» считается не из канона`).toMatch(call)
  })

  it('своей копии формы логина (набор символов логина) в проекте нет', () => {
    // Сигнатура — именно набор символов логина ребёнка (`a-z0-9._-`). Наборы вида
    // `a-z0-9` без точки и подчёркивания — ДРУГИЕ правила (например, очистка sub
    // внешнего SSO в lib/auth/radarLink.ts) и к логину ребёнка отношения не имеют.
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /a-z0-9\._-/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('своей копии синтетического адреса (домен) в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /children\.trener\.invalid/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('своего запроса «ребёнок по логину» в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /login\s*:\s*\{\s*equals\s*:/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('запись логина нормализуется сервером на ЛЮБОМ пути (collections/Users.ts)', () => {
    // Правило, применённое только в маршруте приложения, обходится записью
    // владельцем (админка) — а это и есть второй дефект (регистр). Проверяем
    // ПОДКЛЮЧЕНИЕ хука, а не сам факт импорта.
    const code = stripComments(read('collections/Users.ts'))
    expect(code).toMatch(/beforeChange[^\]]*childLoginOnWrite/)
  })

  it('развилка входа держит ОБЕ ветви: адрес и логин ребёнка', () => {
    // Убрать запасную ветку (логин ребёнка) — ребёнок с «@» в логине снова не
    // сможет войти; убрать адресную ветку — взрослый перестанет входить по адресу.
    const code = stripComments(read('app/(frontend)/auth/password-login/route.ts'))
    expect(code).toMatch(/isEmailIdentifier\s*\(/)
    expect(code).toMatch(/childLoginAccountWhere\s*\(/)
  })
})
