import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «подпись автора — по канону» (ADR-0011).
//
// Правило «как зовут автора» живёт в двух половинах:
//
//   • ЗАПИСЬ (снимок имени в неизменяемом сообщении) — lib/authorName.ts,
//     `authorNameOf`: три маршрута-писателя;
//   • ПОКАЗ (подпись под сообщением на экране) — lib/authorName.ts, `authorLabel`:
//     шесть мест.
//
// Показ был написан в шести местах и в ЧЕТЫРЁХ формах:
//
//   • app/(frontend)/chat/[id]/page.tsx — `m.authorName || 'Участник'`;
//   • app/(frontend)/match/[id]/page.tsx — `{comment.authorName}` (без запасного
//     варианта);
//   • app/(frontend)/parent/payment-chat/page.tsx и
//     app/(frontend)/coach/payment-chats/[id]/page.tsx — `{message.authorName}`
//     (тоже без запасного варианта);
//   • app/(frontend)/parent/ask/[id]/page.tsx и
//     app/(frontend)/coach/question/[id]/page.tsx — подпись по РОЛИ в одном и по
//     НАЛИЧИЮ имени в другом.
//
// Расхождение было неочевидным: канон имён прямо говорит, что имя из одних
// пробелов — это «имени нет» и подписью должна стать надпись МЕСТА. На экранах
// это правило не действовало, и у пользователя без имени подпись автора была
// ПУСТОЙ (в нитке вопроса имя приходит живым — пустая подпись получалась
// сегодня, а не только на старых записях).
//
// Приёмка мутационная: вернуть свою подпись автора (свой `|| '…'`, свой
// `?? 'Тренер'`, свой `author?.name`) — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'threadMessages.gates.test.ts'

const AUTHOR_NAME_HOME = 'lib/authorName.ts'
const THREAD_HOME = 'lib/threadMessages.ts'

/**
 * Места, которые строят подпись автора по СНИМКУ (имя в неизменяемом сообщении).
 *
 * Экраны нитки в списке ниже подпись не строят: её собирает канон переписки.
 */
const LABEL_CONSUMERS = [
  'app/(frontend)/chat/[id]/page.tsx',
  'app/(frontend)/match/[id]/page.tsx',
  'app/(frontend)/parent/payment-chat/page.tsx',
  'app/(frontend)/coach/payment-chats/[id]/page.tsx',
]

/** Экраны нитки «вопрос тренеру» — переписку собирает канон, а не экран. */
const THREAD_SCREENS = [
  'app/(frontend)/parent/ask/[id]/page.tsx',
  'app/(frontend)/coach/question/[id]/page.tsx',
]

/** Все места, где подпись автора попадает на экран. */
const ALL_LABEL_SITES = [...LABEL_CONSUMERS, ...THREAD_SCREENS]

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
 * Комментарии вырезаются ДО проверки: гейт ищет КОД, а не упоминание правила
 * в тексте (описание дефекта в комментарии — не сам дефект). Ложное срабатывание
 * хуже отсутствия гейта (правило репозитория).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** Тело вызова по скобкам: от открывающей до парной закрывающей. */
const balanced = (code: string, openIndex: number): string | null => {
  if (code[openIndex] !== '(') return null
  let depth = 0
  for (let i = openIndex; i < code.length; i++) {
    if (code[i] === '(') depth++
    else if (code[i] === ')') {
      depth--
      if (depth === 0) return code.slice(openIndex, i + 1)
    }
  }
  return null
}

/** Диапазоны (индексы), занятые вызовами `authorLabel(...)`. */
const authorLabelRanges = (code: string): [number, number][] => {
  const ranges: [number, number][] = []
  const re = /authorLabel\s*\(/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const openIndex = code.indexOf('(', match.index)
    const body = balanced(code, openIndex)
    if (!body) continue
    ranges.push([openIndex, openIndex + body.length])
  }
  return ranges
}

/**
 * Своя подпись автора: обращение к имени снимка вне канона.
 *
 * Ловится по форме: `.authorName` вне вызова `authorLabel(...)` — то есть подпись
 * собрана мимо канона (`m.authorName || 'Участник'`, `{comment.authorName}`).
 */
const hasOwnAuthorLabel = (code: string): boolean => {
  const ranges = authorLabelRanges(code)
  const re = /\.authorName\b/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const inside = ranges.some(([from, to]) => match!.index >= from && match!.index < to)
    if (!inside) return true
  }
  return false
}

/**
 * Свой запасной вариант для имени АВТОРА: `author?.name ?? '…'`.
 *
 * Ловится только по связи автора (`author?.name`, `author.name`): чужие `.name`
 * (например, `s.name || s.email` в списке сотрудников) — другое правило, и гейт
 * его не трогает.
 */
const OWN_AUTHOR_FALLBACK = /author\s*\??\.\s*name\s*(?:\?\?|\|\|)/

describe('канон «подпись автора» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/authorName.ts и web/src/lib/threadMessages.ts', () => {
    // Регулярки, а не строки: гейт lib/canonRules.gates.test.ts ищет объявление
    // правила по тексту «const <имя>» во ВСЕХ файлах, включая тесты — и такой
    // текст в этом файле был бы принят за копию правила.
    expect(read(AUTHOR_NAME_HOME)).toMatch(/export\s+const\s+authorLabel/)
    expect(read(AUTHOR_NAME_HOME)).toMatch(/export\s+const\s+authorNameOf/)
    expect(read(THREAD_HOME)).toMatch(/export\s+const\s+threadMessages/)
  })

  it('правило «подпись автора» определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== AUTHOR_NAME_HOME)
      .filter(({ code }) => /export\s+const\s+(authorLabel|authorNameOf)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('правило «переписка нитки» определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== THREAD_HOME)
      .filter(({ code }) => /export\s+const\s+threadMessages\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(LABEL_CONSUMERS)('$file читает правило подписи из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: подпись автора собрана мимо канона имён`).toMatch(/authorLabel\s*\(/)
  })

  it.each(THREAD_SCREENS)('$file собирает переписку по канону', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: переписка собрана мимо канона`).toMatch(/threadMessages\s*\(/)
  })

  it('подпись автора на экране не собирается мимо канона', () => {
    const offenders = ALL_LABEL_SITES.filter((file) =>
      hasOwnAuthorLabel(stripComments(read(file))),
    )
    expect(offenders).toEqual([])
  })

  it('своего запасного варианта для имени автора нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel.startsWith('app/'))
      .filter(({ code }) => OWN_AUTHOR_FALLBACK.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })
})
