import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт против рецидива (промт КАРМАНА #548): инвариант «окончание тренировки
// позже начала» проверялся только там, где обе даты приходили в ОДНОМ запросе.
// Частичная правка («передвинул конец») и правка через админку в проверку не
// попадали — тренировка оставалась с окончанием раньше начала, и ничто об этом
// не сообщало.
//
// Гейт держит ТРИ вещи, иначе правило можно тихо выключить:
//   1. гейт ПОДКЛЮЧЁН к коллекции training-sessions (иначе инвариант живёт
//      только в разборе входа — то есть ровно там, где он и не работает);
//   2. правило определено ровно в одном месте (lib/sessionInput.ts);
//   3. маршрут отвечает на нарушение 400 с причиной, а не 404 «не найдено»
//      (иначе тренер получит «тренировка исчезла» вместо «даты не сходятся»).
const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'sessionRange.gates.test.ts'
const CANON_HOME = 'lib/sessionInput.ts'
const COLLECTION = 'collections/TrainingSessions.ts'
const ROUTE = 'app/(frontend)/coach/session/route.ts'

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
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))

/** Исходники без тестов — проверка «инлайновой копии правила нет». */
const prodSources = (): { rel: string; code: string }[] =>
  sources().filter(({ rel }) => !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx'))

/** Комментарии вырезаются: описание дефекта — не сам дефект. */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('инвариант дат тренировки — на всех путях записи', () => {
  it('гейт подключён к коллекции training-sessions', () => {
    const code = sources().find(({ rel }) => rel === COLLECTION)?.code ?? ''
    expect(code).toMatch(/beforeChange:\s*\[[^\]]*guardSessionRange/)
  })

  it('правило «окончание позже начала» определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /const\s+sessionRangeValid\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('текст ошибки задан ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /const\s+SESSION_RANGE_ERROR\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайнового сравнения «конец позже начала» в проекте нет', () => {
    // Копия правила вернулась бы сюда тихо: своё сравнение двух дат в коде.
    const offenders = prodSources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /Date\.parse\([^)]*\)\s*<=\s*Date\.parse\(/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('маршрут отвечает 400 с причиной, а не 404 «не найдено»', () => {
    const code = sources().find(({ rel }) => rel === ROUTE)?.code ?? ''
    expect(code).toContain('SESSION_RANGE_ERROR')
  })
})
