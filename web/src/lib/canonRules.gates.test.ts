import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «канон правила — в одном месте» (ADR-0011).
//
// Копии правил расходятся — ровно на этом и ловится гейт:
//   • разбор связи в одной копии приводит строковый id к числу, в другой — нет
//     (сравнение «число === строка» → ложный отказ по доступу/привязке);
//   • адрес клиента в одной копии берётся с КОНЦА цепочки x-forwarded-for (тот, что
//     дописал прокси), в другой — с НАЧАЛА (клиентский, подделываемый: подделка даёт
//     новый бакет лимита на каждый запрос — полный обход ограничения частоты).
//
// Приёмка мутационная: вернуть локальную копию relId/clientIp или свой разбор связи
// в любом файле — этот тест обязан покраснеть.
const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'canonRules.gates.test.ts'

const REL_ID_HOME = 'lib/relId.ts'
const CLIENT_IP_HOME = 'lib/requestMeta.ts'
const COACHES_HOME = 'lib/coaches.ts'
const CLEANUP_HOME = 'hooks/cleanupRelations.ts'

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

/**
 * Свой разбор связи id в ternar'е: `typeof x === 'object' ? … x.id : …`.
 *
 * Разбор окна сделан по строкам, а не одним regexp'ом по всему файлу: иначе гейт
 * цепляет соседний код (страница с `thread.parent.name`, `id: String(m.id)` и т.п.) —
 * ложное срабатывание хуже отсутствия гейта.
 */
const hasInlineIdParse = (code: string): boolean => {
  const re = /typeof\s+[\w.]+\s*===\s*'object'/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    // Окно: до ближайшей пустой строки или `;` (иначе — не больше 200 символов).
    const rest = code.slice(match.index, match.index + 200)
    const stop = rest.search(/;\s|\n\s*\n/)
    const window = stop === -1 ? rest : rest.slice(0, stop)
    // Тернарный оператор: не `?.` и не `??`.
    const q = /(?<![?.])\?(?![?.])/.exec(window)
    if (!q) continue
    const lines = window.slice(q.index + 1).split('\n')
    // Ветка тернара — та же строка; если строка кончилась на `?`, ветка — следующая.
    const branch = lines[0].trim().length > 0 ? lines[0] : (lines[1] ?? '')
    if (/\.id\b/.test(branch)) return true
  }
  return false
}

describe('канон правил — в одном месте (ADR-0011)', () => {
  it('relId определён ровно в одном месте — lib/relId.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== REL_ID_HOME)
      .filter(({ code }) => /const\s+relId\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('clientIp определён ровно в одном месте — lib/requestMeta.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CLIENT_IP_HOME)
      .filter(({ code }) => /const\s+clientIp\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('правило «тренеры группы» живёт в одном месте — lib/coaches.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== COACHES_HOME)
      .filter(({ code }) => /const\s+groupCoachIds\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('своего разбора relationship-id (typeof … === \'object\' ? … .id : …) в проекте нет', () => {
    const offenders = sources()
      .filter(({ code }) => hasInlineIdParse(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('загрузка группы с её тренерами живёт в одном месте — lib/coaches.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== COACHES_HOME)
      .filter(({ code }) => /const\s+groupCoaches\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('правило «удалить связанные записи по полю связи» живёт в одном месте — hooks/cleanupRelations.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CLEANUP_HOME)
      .filter(({ code }) => /const\s+deleteRelations(BestEffort|Strict)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('в хуках очистки удаление по связи делается только через канон', () => {
    // Копия правила вернулась бы сюда тихо: свой цикл payload.delete в хуке.
    // Текст комментариев не считается вызовом (нужна открытая скобка рядом).
    const offenders = sources()
      .filter(({ rel }) => rel.startsWith('hooks/'))
      .filter(({ rel }) => rel !== CLEANUP_HOME)
      .filter(({ code }) => /payload\.delete\(\{/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })
})
