import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «подпись пользователя — по канону» (ADR-0011).
//
// Правило «показывать человека списком» («имя, а если имени нет — почта») было
// написано в ВОСЬМИ местах — своими словами, и в трёх из них с РАЗНЫМ ответом на
// вопрос «а если имени нет?»:
//
//   • app/(frontend)/coach/payment-chats/[id]/page.tsx — запасного варианта не
//     было вовсе: подпись родителя без имени была ПУСТОЙ (у `users.name` нет ни
//     обязательности, ни проверки), тогда как в шести других местах показывалась
//     почта;
//   • app/(frontend)/coach/requests/page.tsx — `??` вместо `||`: пустая строка не
//     пустое значение для `??`, цепочка останавливалась на пустой подписи;
//   • app/(frontend)/coach/questions/page.tsx — свой запасной вариант («Родитель»),
//     которого не было ни в одном другом месте.
//
// ПРОБЕЛ ГЕЙТА (найден 07.12, нить обслуживания): копия на СПИСКЕ платёжных
// диалогов (`app/(frontend)/coach/payment-chats/page.tsx`) — `typeof
// thread.parent === 'object' ? thread.parent.name : 'Родитель'` — не попала ни в
// список потребителей, ни под детектор: прежний детектор ловил цепочку «имя ИЛИ
// почта», а здесь запасного варианта не было ВООБЩЕ. Родитель без имени (а он
// без имени по основному пути — acceptInvite заводит User без `name`) показывался
// на списке ПУСТОЙ подписью, тогда как на карточке диалога — почтой. Один человек,
// разные подписи на двух экранах одного же раздела.
//
// Плюс сам разбор связи был свой: `typeof null === 'object'` — правда, то есть на
// пустой связи список читал `null.name` и падал целиком. Разбор связи вынесен в
// канон (lib/relObject.ts), гейт на него — lib/relObject.gates.test.ts.
//
// Плюс ПЯТЬ копий того же правила в сид-скриптах (lib/demo/seedDemo.ts,
// scripts/seed-dev.ts) — там писали снимок имени автора (`authorName`) своей
// строкой, мимо канона имён (`lib/authorName.ts`).
//
// Приёмка мутационная: вернуть в любое из мест СВОЮ копию правила (формы
// `x.name || x.email`, `x?.name ?? x?.email`, `author.name || author.email`) —
// этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'userLabel.gates.test.ts'
const CANON = 'lib/userLabel.ts'
const AUTHOR_NAME_CANON = 'lib/authorName.ts'

/** Места, которые ДОЛЖНЫ читать подпись пользователя из канона. */
const CONSUMERS = [
  'lib/coverage.ts',
  'app/(frontend)/coach/payments/player/[id]/page.tsx',
  'app/(frontend)/coach/staff/page.tsx',
  'app/(frontend)/coach/questions/page.tsx',
  'app/(frontend)/coach/requests/parent-search/route.ts',
  'app/(frontend)/coach/requests/AdultRequestRow.tsx',
  'app/(frontend)/coach/requests/page.tsx',
  'app/(frontend)/coach/payment-chats/[id]/page.tsx',
  'app/(frontend)/coach/payment-chats/page.tsx',
]

/** Места, которые пишут СНИМОК имени автора (`authorName`) — канон имён. */
const SNAPSHOT_WRITERS = ['lib/demo/seedDemo.ts', 'scripts/seed-dev.ts']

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

/**
 * Инлайновая копия правила «имя, а если имени нет — почта».
 *
 * Ловится по СОЧЕТАНИЮ «имя» и «почта» рядом: `.name || … .email`,
 * `.name ?? … .email` (с `?.` или без). По одному `.name` гейт не смотрит —
 * «имя без запасного варианта» само по себе встречается у детей, групп и
 * филиалов, и это другое правило.
 */
const INLINE_LABEL_COPY = /\.name\s*(?:\|\||\?\?)\s*[\w.?]*\.email/

/**
 * Копия правила с ЗАПАСНЫМ ВАРИАНТОМ ВООБЩЕ: имя человека читается прямо со
 * связи, без цепочки «имя → почта → надпись места».
 *
 * Форма: `typeof <связь> === 'object' ? <связь>.name : …` (и с ведущим
 * `x &&`). Это ровно та форма, на которой гейт был слеп: прежний детектор
 * INLINE_LABEL_COPY ловит цепочку «имя ИЛИ почта», а копия без запасного
 * варианта под неё не подходила — и уехала в прод как ПУСТАЯ подпись родителя
 * без имени.
 *
 * `(?<![!=])` — чтобы `!== 'object'` (проверка ввода) не считалось проверкой
 * связи: в `!==` подстрока `===` тоже есть.
 */
const BARE_RELATION_NAME =
  /typeof\s+[\w.]+\s*(?<![!=])===\s*'object'\s*\?\s*[\w.?]+\.name\b/

describe('канон «подпись пользователя» (ADR-0011)', () => {
  it('канон на месте: web/src/lib/userLabel.ts', () => {
    expect(read(CANON)).toMatch(/export\s+const\s+userLabel/)
  })

  it('правило «подпись пользователя» определено ровно в одном месте', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => /export\s+const\s+userLabel\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('подпись пользователя и подпись автора — разные правила, разные каноны', () => {
    // Правило «подпись АВТОРА» (имя в неизменяемом сообщении и подпись под
    // сообщением) живёт в lib/authorName.ts. Правило «подпись ПОЛЬЗОВАТЕЛЯ в
    // списке» — здесь. Смешивать их нельзя: у правила автора запасной вариант
    // приходит аргументом, у правила пользователя вторым шагом всегда почта.
    expect(read(CANON)).not.toMatch(/authorLabel|authorNameOf|storedUserName/)
    expect(read(AUTHOR_NAME_CANON)).not.toMatch(/userLabel/)
  })

  it.each(CONSUMERS)('$file читает правило подписи из канона', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: подпись пользователя собрана мимо канона`).toMatch(/userLabel\s*\(/)
    expect(code, `${file}: канон подписи не импортирован`).toMatch(
      /from\s+'[^']*userLabel'/,
    )
  })

  it.each(SNAPSHOT_WRITERS)('$file пишет снимок имени автора по канону имён', (file) => {
    const code = stripComments(read(file))
    expect(code, `${file}: снимок имени автора пишется мимо канона имён`).toMatch(
      /authorNameOf\s*\(/,
    )
  })

  it('инлайновой копии правила «имя, а если имени нет — почта» в проекте нет', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => INLINE_LABEL_COPY.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('имени человека не читают прямо со связи, без запасного варианта', () => {
    // Слепое место прежнего гейта: копия без запасного варианта («имя, и всё»)
    // не попадала под INLINE_LABEL_COPY и давала ПУСТУЮ подпись на экране.
    const offenders = sources()
      .filter(({ rel }) => rel !== CANON)
      .filter(({ code }) => BARE_RELATION_NAME.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })
})
