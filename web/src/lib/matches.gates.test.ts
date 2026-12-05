import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «автор гола — ребёнок из группы матча — одно правило» (ADR-0011).
//
// Правило «кто может быть автором гола в матче группы» на ПУТИ ЗАПИСИ МАРШРУТА было
// написано в ДВУХ местах — ПОБАЙТНО ОДИНАКОВЫМ блоком:
//
//   • app/(frontend)/coach/match/route.ts — создание матча;
//   • app/(frontend)/coach/match/result/route.ts — внесение результата.
//
// Обе копии состояли из одного и того же: прочитать детей группы (канон «дети
// групп», lib/groupChildren.ts), собрать из них множество допустимых игроков и
// отдать его разбору авторов (parseMatchScorers). Правило надо было искать в двух
// файлах, а третий маршрут («переиграть матч») скопировал бы его снова — и забыл бы
// про лимит выборки или про тихое отбрасывание.
//
// Приёмка мутационная: вернуть в любой маршрут свою копию подготовки правила
// (чтение детей группы + множество их id) — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'matches.gates.test.ts'
const CANON = 'lib/matches.ts'

/** Маршруты, которые обязаны читать правило из канона. */
const CONSUMERS = [
  'app/(frontend)/coach/match/route.ts',
  'app/(frontend)/coach/match/result/route.ts',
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
 * Своя копия правила: подготовка «дети группы → множество id игроков».
 *
 * Признак — ДВА вместе:
 *   • вызов канона «дети групп» (`groupChildren(`);
 *   • множество, собранное из id'ов этих детей (`new Set(...map(... .id))`).
 *
 * По одному признаку ловить нельзя: `new Set(...map(...))` есть у многих мест
 * (родители детей групп, филиалы по группам), и это ДРУГИЕ правила.
 */
const hasScorerGroupCopy = (code: string): boolean => {
  if (!/groupChildren\s*\(/.test(code)) return false
  return /new Set\(\s*[\w.]+\.map\([\s\S]{0,40}?\.id\b/.test(code)
}

describe('канон «автор гола — ребёнок из группы матча» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/matches.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const parseScorersForGroup')
    // Разбор авторов — тот же канон, что и раньше (lib/matches.ts).
    expect(code).toContain('parseMatchScorers')
  })

  it('правило определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /export const parseScorersForGroup\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(CONSUMERS)('$file читает правило только из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: «автор гола из группы» считается не из канона`).toContain(
      'parseScorersForGroup',
    )
    // Своей подготовки правила в маршруте быть не должно: ни чтения детей группы,
    // ни собирания множества игроков, ни собственного разбора авторов.
    expect(code, `${file}: своё чтение детей группы`).not.toContain('groupChildren')
    expect(code, `${file}: свой разбор авторов голов`).not.toContain('parseMatchScorers')
  })

  it('своей копии правила («дети группы → множество id игроков») в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => hasScorerGroupCopy(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('лимит выборки задаёт вызывающий, а не зашит в канон', () => {
    // Канон не навязывает единый предел: у каждого места своя задача. Навязывание
    // изменило бы поведение (как в каноне «дети групп», lib/groupChildren.ts).
    const code = read(CANON)
    const body = code.slice(code.indexOf('export const parseScorersForGroup'))
    expect(body).toMatch(/limit\?: number/)
    expect(body).not.toMatch(/limit:\s*\d+/)
  })

  it('пустой ввод не читает детей группы (запроса нет)', () => {
    // Как было в маршрутах: проверка «массив ли это» стояла ДО чтения детей группы.
    const code = read(CANON)
    const body = code.slice(code.indexOf('export const parseScorersForGroup'))
    const guardAt = body.indexOf('if (!Array.isArray(raw)')
    const readAt = body.indexOf('groupChildren(')
    expect(guardAt).toBeGreaterThan(-1)
    expect(readAt).toBeGreaterThan(-1)
    expect(guardAt).toBeLessThan(readAt)
  })

  // ─── Мусорный ввод в авторах голов не теряется молча (промт КАРМАНА #1388) ───
  //
  // Канон различает два отказа: мусорный ввод клиента (id не число, голов не
  // число/вне диапазона) — 400 с причиной; гонка «ребёнка перевели» — тихо.
  // Раньше оба отказа были слиты в один («строку отбросить»), и строка автора с
  // живым id и числом голов исчезала: тренер видел «✓ Сохранено», а гола в матче
  // не было.
  //
  // Приёмка мутационная: убрать проверку исхода разбора в любом из двух
  // маршрутов — этот тест обязан покраснеть.

  it.each(CONSUMERS)('$file разбирает исход разбора авторов (мусор → 400 с причиной)', (file) => {
    const code = stripComments(read(file))
    // Разбор возвращает исход (ok / bad-input) — маршрут обязан его разобрать.
    expect(code, `${file}: исход разбора авторов не проверяется`).toMatch(
      /await\s+parseScorersForGroup\([\s\S]{0,240}?\.ok\b/,
    )
    // Ответ по мусорному вводу — 400 с причиной из канона.
    expect(code, `${file}: нет ответа 400 по мусорному вводу`).toMatch(
      /SCORER_GOALS_BAD_INPUT[\s\S]{0,160}?status:\s*400/,
    )
  })

  it.each(CONSUMERS)('$file отвечает на счёт вне диапазона причиной, а не безликим 400', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: счёт вне диапазона — без причины`).toMatch(
      /MATCH_SCORE_BAD_INPUT[\s\S]{0,160}?status:\s*400/,
    )
  })

  it('канон различает мусорный ввод и гонку (два разных исхода)', () => {
    const code = read(CANON)
    // Мусорный ввод — отказ...
    expect(code).toMatch(/reason:\s*'bad-input'/)
    // ...а гонка (ребёнок не из группы) — тихая: строка просто не попадает в ответ.
    expect(code).not.toMatch(/if \(!validPlayerIds\.has\(player\)\)\s*return/)
  })

  it('тексты отказов собраны из границ канона (числа не продублированы)', () => {
    const code = read(CANON)
    expect(code).toMatch(/MATCH_SCORE_BAD_INPUT\s*=\s*`[^`]*\$\{MIN_MATCH_SCORE\}[^`]*\$\{MAX_MATCH_SCORE\}/)
    expect(code).toMatch(/SCORER_GOALS_BAD_INPUT\s*=\s*`[^`]*\$\{MIN_SCORER_GOALS\}[^`]*\$\{MAX_SCORER_GOALS\}/)
  })
})
