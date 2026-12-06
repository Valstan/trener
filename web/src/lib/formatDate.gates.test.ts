import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «дата в интерфейсе — одно правило, одно место» (ADR-0011; промт КАРМАНА #1420).
//
// КЛАСС ДЕФЕКТА. Правило «показать дату в интерфейсе» было написано в проекте
// ОДИННАДЦАТЬЮ разными кусками:
//
//   • formatRuDate — «1 июля 2026 г.» — 3 копии;
//   • formatRuDateTime — «1 июля, 18:00» — 4 копии;
//   • короткая дата `toLocaleDateString('ru-RU')` — «01.07.2026» — 6 копий;
//   • дата со временем полной формой `toLocaleString('ru-RU')` — 1 копия;
//   • дата со временем коротким месяцем — 1 копия (жила ещё и СВОЕЙ строкой
//     `const date = (iso) => …` прямо в экране).
//
// ДЫРА ГЕЙТА. Прежний гейт (lib/canonRules.gates.test.ts) ловил только ТОЧНУЮ строку
// опций канона — `toLocaleDateString('ru-RU', { day: 'numeric', month: 'long',
// year: 'numeric' })`. Восемь форм выше были другими строками, поэтому прошли мимо:
// и вернуть копию было нельзя, и починить расхождение — тоже (правило «показывать
// дату» было написано в одиннадцати местах, а «в одном месте» значит одно).
//
// ЧТО ЛОВИТ ГЕЙТ ТЕПЕРЬ. Любое форматирование даты ВНЕ канона: `toLocaleDateString`,
// `toLocaleTimeString`, `Intl.DateTimeFormat` и `toLocaleString` на дате. Ловим по
// СУЩЕСТВУ (вызов форматирования), а не по подстроке опций — иначе гейт краснел бы
// на форме копии, а не на её появлении.
//
// ИСКЛЮЧЕНИЯ — список явный, по одному на правило, и у каждого своя причина:
//   • lib/formatDate.ts — сам канон;
//   • lib/notifications/describe.ts — «время школы» (Europe/Moscow): это ДРУГОЕ
//     правило, оно вшито в тексты уведомлений родителю, и сводить его с интерфейсным
//     — изменение внешнего поведения (решение владельца, docs/PENDING_FOLLOWUPS.md);
//   • lib/fee.ts — «показать сумму»: это число, а не дата.
//
// ПРИЁМКА МУТАЦИОННАЯ:
//   • вернуть в любой экран `new Date(x).toLocaleDateString('ru-RU')` — тест обязан
//     покраснеть и НАЗВАТЬ файл;
//   • вернуть копию с ДРУГИМ набором опций (например `month: 'short'`) — тест обязан
//     покраснеть (прежний гейт на этом молчал);
//   • убрать из канона проверку на неразбираемое значение — тест обязан покраснеть;
//   • объявить в экране свой `formatRuDate` — тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'formatDate.gates.test.ts'
const CANON_HOME = 'lib/formatDate.ts'

/**
 * Файлы, где форматирование даты — НЕ копия канона, а другое правило.
 * Список — ОДИН, и у каждой записи своя причина.
 */
const ALLOWED: Record<string, string> = {
  [CANON_HOME]: 'сам канон «показать дату в интерфейсе»',
  'lib/notifications/describe.ts': '«время школы» (Europe/Moscow) — другое правило, другое решение владельца',
  'lib/fee.ts': '«показать сумму» — это число, а не дата',
}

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

/** Комментарии вырезаются: описание дефекта — не сам дефект. */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

type Source = { rel: string; code: string }

let cachedSources: Source[] | null = null

const prodSources = (): Source[] => {
  if (!cachedSources) {
    cachedSources = walk(SRC)
      .map((file) => ({
        rel: relative(SRC, file).split(sep).join('/'),
        code: readFileSync(file, 'utf8'),
      }))
      .filter(({ rel }) => rel !== SELF && !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx'))
  }
  return cachedSources
}

/** Вызовы форматирования даты. */
const DATE_FORMAT_CALLS = /\.toLocaleDateString\s*\(|\.toLocaleTimeString\s*\(|\bIntl\.DateTimeFormat\b/

/** `toLocaleString` — общий метод: и дата, и число. Дата — если в файле есть Date. */
const LOCALE_STRING_CALL = /\.toLocaleString\s*\(/
const MENTIONS_DATE = /\bDate\b/

/** Своё объявление канонической функции — копия правила по имени. */
const CANON_DECLARATION = /\b(?:const|let|var|function)\s+formatRu(?:Date|DateTime|ShortDate|DateTimeSeconds|DateTimeShortMonth)\b/

/**
 * Быстрый фильтр по СЫРОМУ коду: если в файле нет ни одного из этих слов, он
 * заведомо не трогает дату — комментарии вырезать не нужно.
 *
 * Нужен, чтобы гейт не упирался в таймаут на полном прогоне: 163 файла идут
 * параллельно, и гейт, который читает ВСЁ дерево, должен быть дешёвым. Тот же
 * приём описан в lib/canonRules.gates.test.ts («содержимое исходников во время
 * прогона не меняется» — читаем один раз).
 */
const MAY_TOUCH_DATE = /toLocale|Intl\.|formatRu/

describe('дата в интерфейсе — одно правило, одно место (промт КАРМАНА #1420)', () => {
  it('форматирования даты вне канона нет', () => {
    const offenders: string[] = []
    for (const { rel, code } of prodSources()) {
      if (rel in ALLOWED) continue
      if (!MAY_TOUCH_DATE.test(code)) continue
      const stripped = stripComments(code)
      if (DATE_FORMAT_CALLS.test(stripped)) {
        offenders.push(`${rel}: форматирование даты мимо канона`)
        continue
      }
      if (LOCALE_STRING_CALL.test(stripped) && MENTIONS_DATE.test(stripped)) {
        offenders.push(`${rel}: toLocaleString на дате мимо канона`)
      }
    }
    expect(offenders).toEqual([])
  }, 20_000)

  it('своей копии канонической функции вне канона нет', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => MAY_TOUCH_DATE.test(code))
      .filter(({ code }) => CANON_DECLARATION.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  }, 20_000)

  it('исключения — по одному на правило, и каждое с причиной', () => {
    for (const [file, reason] of Object.entries(ALLOWED)) {
      expect(reason.length, file).toBeGreaterThan(0)
    }
  })

  it('канон на месте: все четыре вида даты и прочерк на мусоре', () => {
    const code = readFileSync(join(SRC, ...CANON_HOME.split('/')), 'utf8')
    for (const fn of [
      'formatRuDate',
      'formatRuShortDate',
      'formatRuDateTime',
      'formatRuDateTimeSeconds',
      'formatRuDateTimeShortMonth',
    ]) {
      expect(code, fn).toContain(`export const ${fn} =`)
    }
    // Мусор и пустое значение не превращаются в «Invalid Date»/«01.01.1970».
    // Проверяется КОД, а не комментарий: описание дефекта — не сам дефект.
    const codeOnly = stripComments(code)
    expect(codeOnly).not.toMatch(/Invalid Date/)
    // У КАЖДОЙ функции канона — свой сторож на неразбираемое значение: счётчики
    // должны совпадать. Иначе новая функция канона войдёт без сторожа, а гейт
    // (и «Invalid Date» на экране) вернётся.
    const functions = codeOnly.match(/export const format\w+ =/g) ?? []
    const guards = codeOnly.match(/Number\.isNaN\(d\.getTime\(\)\)/g) ?? []
    expect(guards.length, 'сторож на мусор в каждой функции канона').toBe(functions.length)
  })
})
