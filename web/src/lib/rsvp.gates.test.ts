import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «канон правила — в одном месте» (ADR-0011) для ОТВЕТА РОДИТЕЛЯ «придём».
//
// Правило «отправить ответ об участии ребёнка и посмотреть ответ сервера» было
// написано в двух экранах родителя, и копии разошлись:
//
//   • app/(frontend)/parent/schedule/RsvpButtons.tsx — ответ СМОТРИТ:
//     `if (!res.ok) throw` → откат оптимистичного состояния и просьба повторить;
//   • app/(frontend)/parent/ParentInbox.tsx — ответ НЕ смотрит: `await fetch(...)`
//     без проверки кода ответа.
//
// Последствие расхождения было не косметическим: сервер отказывает по делу
// (400 — тренировка не из группы ребёнка, 403 — ребёнок не этот, 404, 401, 500 —
// гонка двух параллельных тапов, которую маршрут прямо просит родителя повторить),
// а родитель всё равно видел «Придём». У тренера на coverage-экране ребёнок
// оставался «не ответил», и ответ терялся молча.
//
// Канон — lib/rsvp.ts (submitRsvp). Свой fetch к /parent/rsvp вне канона обязан
// покраснить этот тест.
//
// Приёмка мутационная: вернуть в любой экран свой fetch к /parent/rsvp или
// убрать из канона проверку ответа — тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'rsvp.gates.test.ts'
const RSVP_HOME = 'lib/rsvp.ts'

/** Экраны родителя, которые отправляют ответ «придём / не придём». */
const RSVP_SCREENS = [
  'app/(frontend)/parent/ParentInbox.tsx',
  'app/(frontend)/parent/schedule/RsvpButtons.tsx',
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

// Дерево читается ОДИН раз на запуск тест-файла (как в canonRules.gates.test.ts):
// содержимое исходников во время прогона не меняется, а перечитывать всё дерево
// на каждый тест — лишняя работа, на которой гейт однажды уже краснел по
// таймауту на ПРАВИЛЬНОМ коде.
let cachedSources: { rel: string; code: string }[] | null = null

const allSources = (): { rel: string; code: string }[] => {
  if (!cachedSources) {
    cachedSources = walk(SRC).map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))
  }
  return cachedSources
}

/** Исходники без тестов: копия правила в ПРОДАКШН-коде — вот что ловим. */
const prodSources = (): { rel: string; code: string }[] =>
  allSources().filter(
    ({ rel }) =>
      rel !== SELF && !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx'),
  )

/**
 * Комментарии вырезаются ДО проверки: описание дефекта в комментарии — не сам
 * дефект. Строковые литералы не разбираются (те же оговорки, что в
 * canonRules.gates.test.ts).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** Вызов fetch к /parent/rsvp — с любой формой кавычек и пробелов. */
const FETCH_RSVP = /fetch\s*\(\s*['"`]\/parent\/rsvp['"`]/

describe('канон ответа RSVP — в одном месте (ADR-0011)', () => {
  it('свой fetch к /parent/rsvp есть только в каноне — lib/rsvp.ts', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== RSVP_HOME)
      .filter(({ code }) => FETCH_RSVP.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('канон на месте: submitRsvp отправляет ответ и возвращает вердикт сервера', () => {
    const code = readFileSync(join(SRC, ...RSVP_HOME.split('/')), 'utf8')
    expect(code).toMatch(/export const submitRsvp\b/)
    expect(code).toMatch(/export type RsvpResponse\b/)
  })

  it('оба экрана родителя отправляют ответ через канон', () => {
    for (const rel of RSVP_SCREENS) {
      const code = readFileSync(join(SRC, ...rel.split('/')), 'utf8')
      expect(code, rel).toMatch(/submitRsvp\s*\(/)
    }
  })

  it('канон смотрит ответ сервера: отказ не теряется молча (вердикт false, а не всегда true)', () => {
    const code = stripComments(readFileSync(join(SRC, ...RSVP_HOME.split('/')), 'utf8'))
    // Вердикт берётся из кода ответа сервера…
    expect(code).toMatch(/return\s+res\.ok\b/)
    // …а обрыв сети/исключение — тоже отказ, а не «успех».
    expect(code).toMatch(/catch\s*\{[\s\S]*?return\s+false/)
  })
})
