import type { CollectionConfig, Field } from 'payload'
import { describe, expect, it } from 'vitest'

import { Announcements } from './Announcements'
import { Branches } from './Branches'
import { ChatMessages } from './ChatMessages'
import { ChatReads } from './ChatReads'
import { ChatTopics } from './ChatTopics'
import { ChildRegistrations } from './ChildRegistrations'
import { Consents } from './Consents'
import { Devices } from './Devices'
import { Groups } from './Groups'
import { LegalDocuments } from './LegalDocuments'
import { LegalSignatures } from './LegalSignatures'
import { LoginTokens } from './LoginTokens'
import { MatchComments } from './MatchComments'
import { Matches } from './Matches'
import { Notifications } from './Notifications'
import { PaymentMessages, PaymentThreads } from './PaymentThreads'
import { Players } from './Players'
import { QuestionMessages } from './QuestionMessages'
import { Questions } from './Questions'
import { Rsvps } from './Rsvps'
import { Subscriptions } from './Subscriptions'
import { TrainingSessions } from './TrainingSessions'
import { Users } from './Users'

// Гейт «числовые границы поля на пути записи коллекции — кастомная проверка их
// НЕ ТЕРЯЕТ» (ADR-0011: правило — в одном месте).
//
// КЛАСС ДЕФЕКТА — тот же, что у даты (collections/collectionDate.gates.test.ts):
// кастомная `validate` поля ВЫТЕСНЯЕТ штатную проверку поля
// (payload/dist/fields/config/sanitize.js:153 — Payload ставит свою проверку поля
// ТОЛЬКО если кастомной нет), а в штатной проверке поля типа `number` живут
// ВСЕ ограничения сразу: «поле обязательное», «это вообще число», `min` и
// `max`. Значит кастомная проверка обязана взять на себя всё, что делала
// штатная, — иначе ограничение, объявленное в конфиге поля, просто НЕ
// ВЫПОЛНЯЕТСЯ. И это молча: ошибки нет, поле пишется как есть.
//
// ЧТО БЫЛО. У полей счёта матча объявлены `min: 0` и `max: 999`, и своя проверка
// («счёт вводится целиком») их вытеснила. Замерено живьём на стенде (04.12):
// PATCH /api/matches/:id со счётом 1000 (и с -1) отвечал 200 — и значение
// МОЛЧА ПИСАЛОСЬ в базу (колонка `numeric`, без CHECK-ограничения). Маршруты
// /coach/match и /coach/match/result тот же ввод отвергали (400): то же
// правило на трёх путях записи, а на двух из них.
//
// ГЕЙТ ПОВЕДЕНЧЕСКИЙ, А НЕ ПО ТЕКСТУ: он ВЫЗЫВАЕТ проверку поля и смотрит её
// результат. Вернуть свою копию правила, забыть границу или забыть
// обязательность — гейт обязан покраснеть.
//
// ВТОРАЯ ПОЛОВИНА ГЕЙТА — «это вообще число» (промт КАРМАНА #1455). Штатная
// проверка поля типа `number` спрашивает «Number(value) — не NaN?», а
// `Number(true)` = 1 и `Number([])` = 0: булево и массив проходят как «число»,
// уходят в колонку `numeric` и роняют запись на БД — «invalid input syntax for
// type numeric», то есть 500 «Something went wrong» вместо 400 «плохой ввод».
// Замерено живьём на стенде 04.12 (PATCH /api/matches/:id со счётом `true`).
// Значит у КАЖДОГО числового поля проекта должна стоять проверка, которая такой
// мусор отвергает, — иначе дыра живёт в каждом поле заново.
//
// ОХВАТ: ВСЕ коллекции проекта и ВСЕ их поля. Поля типа `date` — не здесь:
// ими владеет гейт даты (collectionDate.gates.test.ts) — у него своя часть
// (календарная реальность) и своя проверка обязательности.

const COLLECTIONS: CollectionConfig[] = [
  Announcements,
  Branches,
  ChatMessages,
  ChatReads,
  ChatTopics,
  ChildRegistrations,
  Consents,
  Devices,
  Groups,
  LegalDocuments,
  LegalSignatures,
  LoginTokens,
  MatchComments,
  Matches,
  Notifications,
  PaymentMessages,
  PaymentThreads,
  Players,
  QuestionMessages,
  Questions,
  Rsvps,
  Subscriptions,
  TrainingSessions,
  Users,
]

type ValidateFn = (
  value: unknown,
  options: {
    req: { t: (key: string, vars?: Record<string, unknown>) => string }
    previousValue?: unknown
    required?: boolean
    min?: number | null
    max?: number | null
    siblingData?: Record<string, unknown>
  },
) => true | string | Promise<true | string>

type FieldInfo = {
  /** Ключ поля: `<slug коллекции>.<путь поля>`. */
  key: string
  type: string
  /** Поле обязательное? */
  required: boolean
  /** Нижняя граница (`min`), если объявлена. */
  min?: number
  /** Верхняя граница (`max`), если объявлена. */
  max?: number
  /** Проверка поля (если есть). */
  validate?: ValidateFn
}

/** Поля, внутри которых живут другие поля. */
const CONTAINERS = ['group', 'array', 'row', 'collapsible', 'tab'] as const

const collectFields = (fields: Field[], prefix: string, out: FieldInfo[]): void => {
  for (const field of fields) {
    const name = 'name' in field && typeof field.name === 'string' ? field.name : null
    const path = name ? (prefix ? `${prefix}.${name}` : name) : prefix
    const info = field as unknown as {
      type: string
      required?: boolean
      min?: number
      max?: number
      validate?: ValidateFn
    }
    out.push({
      key: path,
      type: info.type,
      required: info.required === true,
      min: typeof info.min === 'number' ? info.min : undefined,
      max: typeof info.max === 'number' ? info.max : undefined,
      validate: typeof info.validate === 'function' ? info.validate : undefined,
    })
    if ((CONTAINERS as readonly string[]).includes(field.type)) {
      const sub = (field as { fields?: Field[] }).fields
      if (Array.isArray(sub)) collectFields(sub, path, out)
      continue
    }
    if (field.type === 'blocks') {
      const blocks = (field as { blocks?: { fields?: Field[] }[] }).blocks
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          if (Array.isArray(block.fields)) collectFields(block.fields, path, out)
        }
      }
    }
  }
}

/** Все поля всех коллекций проекта. */
const allFields = (): FieldInfo[] => {
  const out: FieldInfo[] = []
  for (const collection of COLLECTIONS) {
    const found: FieldInfo[] = []
    collectFields(collection.fields ?? [], '', found)
    for (const field of found) out.push({ ...field, key: `${collection.slug}.${field.key}` })
  }
  return out
}

/** Поля типа `number` с объявленной границей — их ограничения обязаны выполняться. */
const boundedNumberFields = (): FieldInfo[] =>
  allFields().filter((f) => f.type === 'number' && (f.min !== undefined || f.max !== undefined))

/** ВСЕ поля типа `number` — правило «это число» обязано быть на каждом из них. */
const numberFields = (): FieldInfo[] => allFields().filter((f) => f.type === 'number')

/**
 * Мусор, который НЕ является числом по существу.
 *
 * `true`/`false` и массивы — тот случай, когда штатная проверка Payload
 * (payload/dist/utilities/isNumber.js) отвечает «число» (`Number(true)` = 1,
 * `Number([])` = 0), и значение уходит в колонку `numeric`, где Postgres
 * отвечает «invalid input syntax for type numeric» ⇒ 500 «Something went wrong»
 * вместо 400 «плохой ввод». Замерено живьём на стенде 04.12: PATCH
 * /api/matches/:id с `{"scoreOur": true, "scoreOpponent": true}` → 500.
 */
const JUNK_NUMBERS: [string, unknown][] = [
  ['true', true],
  ['false', false],
  ['[]', []],
  ['[5]', [5]],
  ['{}', {}],
]

/**
 * Опции проверки — как их передаёт Payload: в `validate` приходит ...field,
 * поэтому `required`, `min` и `max` берутся из конфигурации поля.
 *
 * `previousValue: undefined` — значение считается ИЗМЕНИВШИМСЯ: так проверяется
 * новый ввод (а сохранённое значение Payload проверяет отдельно и судить его
 * нельзя — иначе запись с нестандартным значением стала бы непробиваемой).
 */
const options = (field: FieldInfo) => ({
  req: { t: (key: string) => key },
  previousValue: undefined,
  required: field.required,
  min: field.min,
  max: field.max,
  siblingData: {},
})

/**
 * Штатные отказы Payload по границам числа — их текст и означает «отвергнуто
 * границей». Отказ от правила поля выглядит иначе (у канона даты — свой текст).
 */
const RANGE_REFUSALS = ['validation:greaterThanMax', 'validation:lessThanMin']

/**
 * Проверка поля — с сужением типа: фильтр `f.validate` в `it.each` тип не сужает,
 * а проверка обязана быть (у поля с кастомной проверкой она и есть).
 */
const check = (field: FieldInfo): ValidateFn => {
  const validate = field.validate
  expect(typeof validate, `${field.key}: у поля нет проверки`).toBe('function')
  if (!validate) throw new Error(`${field.key}: у поля нет проверки`)
  return validate
}

describe('числовые границы поля на пути записи коллекции (ADR-0011)', () => {
  it('область гейта не схлопнулась в ноль (страховка на «гейт перестал смотреть»]', () => {
    // Если обход перестанет видеть коллекции (переезд папки, смена экспорта),
    // гейт обязан краснеть, а не молча зеленеть.
    expect(boundedNumberFields().length).toBeGreaterThanOrEqual(6)
    expect(numberFields().length).toBeGreaterThanOrEqual(7)
  })

  it.each(boundedNumberFields().filter((f) => f.validate))(
    '$key: значение вне границ отвергается',
    async (field) => {
      const validate = check(field)
      const { key, min, max } = field
      if (min !== undefined) {
        const below = await validate(min - 1, options({ ...field, required: false }))
        // Отказ — ШТАТНЫЙ, текстом Payload: свой текст означал бы, что правило
        // поля написано мимо канона (у канона — те же тексты, что у Payload).
        expect(below, `${key}: значение ниже нижней границы (${min - 1}) проходит`).toBe(
          'validation:lessThanMin',
        )
      }
      if (max !== undefined) {
        const above = await validate(max + 1, options({ ...field, required: false }))
        expect(above, `${key}: значение выше верхней границы (${max + 1}) проходит`).toBe(
          'validation:greaterThanMax',
        )
      }
    },
  )

  it.each(boundedNumberFields().filter((f) => f.validate))(
    '$key: значение в границах границей не отвергается',
    async (field) => {
      const validate = check(field)
      const { key, min, max } = field
      const inside = min !== undefined ? min : 0
      const result = await validate(inside, options({ ...field, required: false }))
      // Отказ здесь ВОЗМОЖЕН — но только от ПРАВИЛА ПОЛЯ (например, «счёт
      // вводится целиком»: одиночный счёт без пары отвергается правилом поля).
      // Отказ от границы у значения В границах — уже дефект.
      expect(
        RANGE_REFUSALS,
        `${key}: значение в границах (${inside}) отвергается границей`,
      ).not.toContain(result)
    },
  )

  it.each(boundedNumberFields().filter((f) => f.validate))(
    '$key: «это не число» отвергается',
    async (field) => {
      const validate = check(field)
      const { key } = field
      const notNumber = await validate('не число', options({ ...field, required: false }))
      expect(notNumber, `${key}: не-число проходит`).not.toBe(true)
    },
  )

  it.each(allFields().filter((f) => f.type !== 'date' && f.required && f.validate))(
    '$key: обязательность поля не потеряна',
    async (field) => {
      const validate = check(field)
      const { key } = field
      // Payload проверяет «поле обязательное» в СВОЕЙ штатной проверке поля, а
      // кастомная проверка её вытесняет. Значит кастомная обязана взять
      // обязательность на себя — иначе required перестаёт проверяться вовсе.
      const empty = await validate(undefined, options(field))
      expect(empty, `${key}: обязательное поле принимается без значения`).not.toBe(true)
    },
  )

  // ─── «Это вообще число» (промт КАРМАНА #1455) ───────────────────────────────
  //
  // Штатная проверка поля типа `number` отвечает на вопрос «Number(value) — не
  // NaN?», а `Number(true)` = 1 и `Number([])` = 0: булево и массив проходят как
  // «число», уходят в колонку `numeric` и роняют запись на БД (500 вместо
  // 400 «плохой ввод»). Значит у КАЖДОГО числового поля проекта должна стоять
  // проверка, которая такой мусор отвергает.
  //
  // Гейт поведенческий: он ВЫЗЫВАЕТ проверку поля и смотрит результат. Вернуть
  // штатную проверку (то есть снять канон с поля) — гейт обязан покраснеть.

  it.each(numberFields())('$key: у числового поля есть проверка (канон числа)', (field) => {
    // Проверки нет — значит правило «это число» осталось штатным, и мусор
    // уйдёт на БД (500). Проверка есть — правило в одном месте.
    expect(typeof field.validate, `${field.key}: у числового поля нет проверки`).toBe('function')
  })

  it.each(numberFields())('$key: мусор по существу отвергается как «не число»', async (field) => {
    const validate = check(field)
    const { key } = field
    for (const [label, junk] of JUNK_NUMBERS) {
      const result = await validate(junk, options({ ...field, required: false }))
      expect(result, `${key}: мусор «${label}» проходит`).toBe('validation:enterNumber')
    }
  })

  it.each(numberFields())('$key: настоящее число по-прежнему принимается', async (field) => {
    const validate = check(field)
    const { key, min, max } = field
    const inside = min !== undefined ? min : 0
    const result = await validate(inside, options({ ...field, required: false }))
    // Отказ здесь ВОЗМОЖЕН — но только от ПРАВИЛА ПОЛЯ (например, «счёт
    // вводится целиком»: одиночный счёт без пары отвергается правилом поля).
    // Отказ «это не число» у настоящего числа — уже дефект.
    expect(result, `${key}: настоящее число (${inside}) отвергается как «не число»`).not.toBe(
      'validation:enterNumber',
    )
  })
})
