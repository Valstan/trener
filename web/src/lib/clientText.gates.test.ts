import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  MAX_ANNOUNCEMENT_BODY,
  MAX_ANNOUNCEMENT_TITLE,
  MAX_CHAT_MESSAGE_BODY,
  MAX_CHAT_TOPIC_TITLE,
  MAX_CHILD_NAME,
  MAX_COMMENT_BODY,
  MAX_MATCH_LOCATION,
  MAX_MATCH_NOTE,
  MAX_MATCH_OPPONENT,
  MAX_PARENT_NAME,
  MAX_PAYMENT_MESSAGE_BODY,
  MAX_PAYMENT_NOTE,
  MAX_PLAYER_NAME,
  MAX_QUESTION_BODY,
  MAX_REPLY_BODY,
  MAX_SESSION_LOCATION,
  MAX_SESSION_NOTE,
  MAX_USER_NAME,
} from './clientText'

// Гейт «границы текста клиента — в одном месте» (ADR-0011: правило — в одном
// месте; промт КАРМАНА #1058).
//
// Класс дефекта. Границы текста были объявлены в трёх слоях, и числа в них
// разъехались:
//
//   • КОЛЛЕКЦИЯ — `maxLength` на поле (единственный слой, где граница была
//     осмысленной);
//   • КЛИЕНТСКАЯ ФОРМА — `maxLength={…}` литералом;
//   • МАРШРУТ — либо НИЧЕГО не проверял, либо обрезал ТИХО.
//
// Из этого выросло два дефекта:
//
//   1. ТИХОЕ УСЕЧЕНИЕ (8 мест): `body.trim().slice(0, 2000)` — отправитель видел
//      «отправлено», получатель — обрезанный текст, хвост исчезал без слов;
//   2. ОТСУТСТВИЕ ГРАНИЦЫ (6 полей): слишком длинный текст доходил до
//      `payload.create` и ловился валидацией Payload — 400 с ВНУТРЕННИМ
//      английским текстом, то есть клиентский мусор выглядел как «ошибка
//      сервера».
//
// КАНОН (lib/clientText.ts): границы — ИМЕНА в одном файле; разбор текста —
// `parseClientText` (не строка / пусто / длиннее границы → 400 «плохой ввод»).
// Читают его коллекция, маршрут и клиентская форма.
//
// ОБЛАСТЬ ГЕЙТА — весь серверный и клиентский код (web/src/**). В отличие от
// гейта разбора идентификатора (lib/clientInput.gates.test.ts) клиентские
// компоненты тут НЕ исключены: граница текста объявляется в трёх слоях, и
// клиентская форма — полноправный носитель правила.
//
// Приёмка мутационная: вернуть в любой файл старую форму (`.trim().slice(0, N)`
// или литерал границы вместо имени из канона) — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'clientText.gates.test.ts'
const CANON_HOME = 'lib/clientText.ts'

/** Границы канона: числа, которые живут только в lib/clientText.ts. */
const CANON_LIMITS: number[] = [
  MAX_ANNOUNCEMENT_TITLE,
  MAX_ANNOUNCEMENT_BODY,
  MAX_QUESTION_BODY,
  MAX_REPLY_BODY,
  MAX_MATCH_OPPONENT,
  MAX_MATCH_LOCATION,
  MAX_MATCH_NOTE,
  MAX_COMMENT_BODY,
  MAX_PAYMENT_MESSAGE_BODY,
  MAX_PAYMENT_NOTE,
  MAX_SESSION_LOCATION,
  MAX_SESSION_NOTE,
  MAX_CHAT_TOPIC_TITLE,
  MAX_CHAT_MESSAGE_BODY,
  MAX_USER_NAME,
  MAX_PLAYER_NAME,
  MAX_CHILD_NAME,
  MAX_PARENT_NAME,
]

/**
 * Инлайновая копия границы ТЕКСТА в серверном разборе: длина строки сравнивается
 * с ЧИСЛОМ, а не с именем из канона.
 *
 * Ловим только числа-границы канона: сравнение длины с другими числами (`length > 0`,
 * `length > 3`, `length > 512` — длина пути перехода) к границам текста не относится
 * и остаётся литералом.
 */
const INLINE_TEXT_LIMIT = new RegExp(
  `\\.length\\s*(?:>=|>)\\s*(?:${[...new Set(CANON_LIMITS)].join('|')})\\b`,
)

/**
 * Коллекции, в которых ВСЕ поля с границей принадлежат канону.
 *
 * Список явный, а не «по значению»: в Branches/Groups/LegalDocuments есть поля
 * с такими же числами (120/200/500/2000), но это АДМИНСКИЕ поля — их правят
 * через админку Payload, клиентского ввода там нет, и канон к ним не относится.
 */
const CANON_COLLECTIONS = [
  'collections/Announcements.ts',
  'collections/ChatMessages.ts',
  'collections/ChatTopics.ts',
  'collections/ChildRegistrations.ts',
  'collections/MatchComments.ts',
  'collections/Matches.ts',
  'collections/PaymentThreads.ts',
  'collections/Players.ts',
  'collections/QuestionMessages.ts',
  'collections/Questions.ts',
  'collections/Subscriptions.ts',
  'collections/TrainingSessions.ts',
]

/**
 * Потребители канона: маршруты и разборы входа, где правило обязано читаться
 * из lib/clientText.ts, а не жить своей копией.
 */
const CANON_CONSUMERS = [
  'app/(frontend)/account/child-account/route.ts',
  'app/(frontend)/coach/announcement/route.ts',
  'app/(frontend)/coach/match/route.ts',
  'app/(frontend)/coach/payment/route.ts',
  'app/(frontend)/coach/question/[id]/reply/route.ts',
  'app/(frontend)/match/comment/route.ts',
  'app/(frontend)/onboarding/child/submit/route.ts',
  'app/(frontend)/parent/question/route.ts',
  'app/(frontend)/parent/question/[id]/reply/route.ts',
  'app/(frontend)/payment-chat/message/route.ts',
  'lib/chatInput.ts',
  'lib/import/importPlayers.ts',
  'lib/import/parsePlayersCsv.ts',
  'lib/sessionInput.ts',
  'lib/staffInvite.ts',
  // Маршрут сообщения в чат читал канон напрямую — из-за снимка имени автора
  // (`clipText`, `MAX_USER_NAME`). Снимок имени теперь собирает канон
  // «как зовут автора» (lib/authorName.ts), а тот — сам читает канон границ.
  // Текст сообщения маршрут берёт из разбора входа (lib/chatInput.ts) — он в
  // списке сам, и маршрут читает канон через него.
  'lib/authorName.ts',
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

/**
 * Комментарии вырезаются ДО проверки: иначе гейт цепляет исторические упоминания
 * (описание дефекта в комментарии — не сам дефект).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** Продакшн-исходники (без тестов), с путями относительно web/src. */
const sources = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))

/**
 * Импорт канона — именно импорт, а не упоминание пути в комментарии.
 * (Проверено мутацией: «просто убрать импорт» не должен проходить незамеченным.)
 */
const importsCanon = (code: string): boolean => /from\s+'[^']*clientText'/.test(code)

describe('границы текста клиента — в одном месте (ADR-0011)', () => {
  it('тихого усечения текста вне канона нет', () => {
    // Форма прежних копий правила: `что-то.trim().slice(0, N)` — текст режется
    // молча, и ни отправитель, ни получатель об этом не узнают.
    const offenders: string[] = []
    for (const { rel, code } of sources()) {
      if (rel === CANON_HOME) continue // сам канон — эталон
      const stripped = stripComments(code)
      if (/\.trim\(\)\s*\.slice\(\s*0\s*,/.test(stripped)) offenders.push(rel)
    }
    expect(offenders).toEqual([])
  })

  it('границы коллекций объявлены именами из канона, а не литералами', () => {
    const offenders: string[] = []
    for (const rel of CANON_COLLECTIONS) {
      const code = stripComments(readFileSync(join(SRC, ...rel.split('/')), 'utf8'))
      if (/maxLength:\s*\d/.test(code)) offenders.push(`${rel}: maxLength литералом`)
    }
    expect(offenders).toEqual([])
  })

  it('границы клиентских форм объявлены именами из канона, а не литералами', () => {
    // Числа границ канона — в <input>/<textarea> клиентских форм. Другие числа
    // (например, maxLength логина) канона не касаются и остаются литералами.
    const offenders: string[] = []
    for (const { rel, code } of sources()) {
      const stripped = stripComments(code)
      for (const limit of CANON_LIMITS) {
        if (new RegExp(`maxLength=\\{\\s*${limit}\\s*\\}`).test(stripped)) {
          offenders.push(`${rel}: maxLength={${limit}}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('границы в серверных разборах объявлены именами из канона, а не литералами', () => {
    // ЧЕТВЁРТЫЙ слой, которого гейт #1058 не видел: граница проверяется не только в
    // коллекции (`maxLength`) и не только в клиентской форме (`maxLength={…}`), но и
    // в серверном разборе входа — где её объявляли числом. Копия была одна:
    // `name.length > 100` в разборе импорта детей (lib/import/importPlayers.ts) —
    // то же число, что `MAX_PLAYER_NAME`, но своей строкой; разъехаться оно могло
    // только молча (предпросмотр считал по одному числу, применение — по другому).
    const offenders: string[] = []
    for (const { rel, code } of sources()) {
      if (rel === CANON_HOME) continue // сам канон — эталон
      const stripped = stripComments(code)
      const m = stripped.match(INLINE_TEXT_LIMIT)
      if (m) offenders.push(`${rel}: граница литералом (${m[0].trim()})`)
    }
    expect(offenders).toEqual([])
  })

  it('канон жив: границы и разбор текста — в одном файле', () => {
    const code = readFileSync(join(SRC, ...CANON_HOME.split('/')), 'utf8')
    expect(code).toMatch(/export const MAX_ANNOUNCEMENT_TITLE/)
    expect(code).toMatch(/export const parseClientText/)
    expect(code).toMatch(/export const clipText/)
    // Признак канона: «длиннее границы» — ОТКАЗ, а не усечение.
    expect(code).toMatch(/problem: 'too-long'/)
    expect(code).toMatch(/trimmed\.length > max/)
  })

  it('потребители канона читают его, а не держат свои копии', () => {
    const offenders: string[] = []
    for (const rel of CANON_CONSUMERS) {
      const code = readFileSync(join(SRC, ...rel.split('/')), 'utf8')
      if (!importsCanon(code)) offenders.push(`${rel}: не читает lib/clientText`)
    }
    expect(offenders).toEqual([])
  })

  it('канон читают потребители, и их достаточно много', () => {
    // Страховка от «канон есть, а читает его один файл»: правило без потребителей
    // — это не канон, а забытый модуль.
    const consumers = sources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => importsCanon(code))
      .map(({ rel }) => rel)
    expect(consumers.length).toBeGreaterThanOrEqual(25)
    expect(consumers).not.toContain(CANON_HOME)
  })

  it('область гейта не схлопнулась в ноль (страховка на «гейт перестал смотреть»)', () => {
    // Если обход перестанет видеть исходники (переезд папки, смена расширения),
    // гейт обязан краснеть, а не молча зеленеть.
    expect(sources().length).toBeGreaterThanOrEqual(150)
  })
})
