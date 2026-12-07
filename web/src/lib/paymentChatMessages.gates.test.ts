import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «экран платёжного диалога читает сообщения через канон» (ADR-0011: правило
// — в одном месте).
//
// Что было. Экран «Связь с бухгалтерией» (app/(frontend)/parent/payment-chat)
// обходил филиалы и ВНУТРИ каждой ветки делал свой запрос к `payment-messages`:
// `branches.docs.map(async (branch) => … await payload.find(…) …)`. То есть на
// каждый заход на страницу — по запросу НА ФИЛИАЛ (N+1), а промиссы отдавались
// как ДЕТИ массива (отдельный поток на каждый элемент списка).
//
// Теперь сообщения читаются ОДНИМ запросом через канон (lib/paymentChatMessages.ts)
// и раскладываются по ветке на странице.
//
// Приёмка мутационная: вернуть на экран свой запрос к сообщениям (или промиссы
// как дети массива) — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const PAGE = 'app/(frontend)/parent/payment-chat/page.tsx'

const read = (relPath: string): string => readFileSync(`${SRC}/${relPath}`, 'utf8')

/** Комментарии вырезаются: гейт ищет КОД, а не упоминание правила в тексте. */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('канон «сообщения платёжных диалогов» — в одном месте (ADR-0011)', () => {
  it('экран «Связь с бухгалтерией» читает сообщения через канон', () => {
    const code = stripComments(read(PAGE))
    expect(code, 'экран читает сообщения мимо канона (lib/paymentChatMessages.ts)').toContain(
      'paymentMessagesByThread',
    )
  })

  it('экран не читает сообщения платёжных диалогов сам (свой запрос — копия правила)', () => {
    const code = stripComments(read(PAGE))
    expect(code, 'на экране свой запрос к payment-messages').not.toContain(
      "collection: 'payment-messages'",
    )
  })

  it('в обходе списка нет запроса на элемент (N+1) и промиссов-деть', () => {
    const code = stripComments(read(PAGE))
    // `.map(async …)` — это и запрос на каждый элемент списка (N+1), и промиссы
    // как дети массива: отдельный поток на каждый элемент, которым страница не
    // управляет.
    expect(code, 'экран строит список из промиссов').not.toMatch(/\.map\(\s*async\b/)
  })
})
