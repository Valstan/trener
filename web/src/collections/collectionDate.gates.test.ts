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

// Гейт «проверка даты на пути записи коллекции — одна проверка, и она НЕ ТЕРЯЕТ
// обязательность поля» (ADR-0011: правило — в одном месте).
//
// КЛАСС ДЕФЕКТА — два слоя, оба молчаливые.
//
// 1. «Поле обязательное» ТЕРЯЛОСЬ. Кастомная `validate` поля ВЫТЕСНЯЕТ штатную
//    проверку поля типа `date`: Payload ставит свою только если кастомной нет
//    (payload/dist/fields/config/sanitize.js), а «поле обязательное» проверяет
//    ИМЕННО штатная (payload/dist/fields/validations.js — больше этой проверки
//    нет нигде). Значит своя проверка обязана взять на себя обязательность —
//    иначе «Оплачено по» (required: true) можно было не заполнить: проверка
//    проходила, а запись падала уже на NOT NULL в БД (500 вместо отказа).
//
// 2. «Календарная дата существует» НЕ ПРОВЕРЯЛАСЬ на пути записи коллекции
//    (админка Payload, REST-PATCH). Штатная проверка Payload — это
//    «!isNaN(Date.parse(value))», а JS разбирает «2026-02-30» в 2 марта: дата
//    тихо менялась на другую (на маршрутах тот же ввод отвергался — расхождение
//    путей).
//
// ГЕЙТ ПОВЕДЕНЧЕСКИЙ, А НЕ ПО ТЕКСТУ: он ВЫЗЫВАЕТ проверку поля и смотрит её
//    результат. Вернуть свою копию правила, забыть обязательность или снять
//    календарную реальность — гейт обязан покраснеть.
//
// ОХВАТ: ВСЕ коллекции проекта и ВСЕ их поля типа `date`. Дата, которую вводит
//    человек, обязана проверяться каноном; дата, которую проставляет сервер, —
//    перечислена ниже С ПРИЧИНОЙ. Новое поле типа `date` без записи в списке
//    заставит гейт покраснеть (значит — автор решает, клиентская она или
//    серверная), а забытая запись в списке — тоже (значит — правило отмерло).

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

/**
 * Даты, которые НЕ вводит человек: их проставляет сервер (или поле readOnly в
 * админке). Правило «календарная дата существует» к ним неприменимо — значение
 * не приходит от человека, и «30 февраля» в них появиться не может.
 *
 * Причина обязательна: по ней видно, почему поле не проверяется.
 */
const SERVER_SET_DATES: Record<string, string> = {
  'announcements.publishedAt': 'проставляется сервером (defaultValue), в админке readOnly',
  'chat-reads.lastReadAt': 'проставляет сервер (lib/chatRead.ts, markTopicRead)',
  'chat-topics.lastMessageAt': 'проставляет сервер при новом сообщении, в админке readOnly',
  'devices.lastSuccessAt': 'диагностика доставки пуша, серверная, в админке readOnly',
  'legal-signatures.signedAt': 'проставляет сервер при подписи (/coach/legal/sign)',
  'login-tokens.expiresAt': 'срок жизни токена, серверная',
  'login-tokens.usedAt': 'отметка «токен использован», серверная',
  'notifications.changedAt': 'снимок волны изменения, серверный, в админке readOnly',
  'notifications.pushSentAt': 'диагностика пуша, серверная, в админке readOnly',
  'notifications.seenAt': 'отметка «открыто», серверная, в админке readOnly',
  'notifications.ackedAt': 'отметка «принято», серверная, в админке readOnly',
  'payment-threads.lastMessageAt': 'проставляет сервер, в админке readOnly',
  'questions.readAt': 'отметка «прочитано», серверная, в админке readOnly',
  'questions.answeredAt': 'отметка «отвечено», серверная, в админке readOnly',
  'rsvps.respondedAt': 'отметка «ответ дан», серверная, в админке readOnly',
  'training-sessions.changedAt': 'метка волны изменения, серверная, в админке readOnly',
  'training-sessions.prevStartDate': 'снимок прежнего начала, серверная, в админке readOnly+hidden',
  'training-sessions.rsvpReminderSentAt': 'отметка «напоминание отправлено», серверная, readOnly+hidden',
}

type DateField = {
  /** Ключ поля: `<slug коллекции>.<путь поля>`. */
  key: string
  /** Поле обязательное? */
  required: boolean
  /** Проверка поля (если есть). */
  validate: ValidateFn | undefined
}

type ValidateFn = (
  value: unknown,
  options: {
    req: { t: (key: string, vars?: Record<string, unknown>) => string }
    previousValue?: unknown
    required?: boolean
    siblingData?: Record<string, unknown>
  },
) => true | string | Promise<true | string>

/** Поля, внутри которых живут другие поля. */
const CONTAINERS = ['group', 'array', 'row', 'collapsible', 'tab'] as const

const collectDateFields = (fields: Field[], prefix: string, out: DateField[]): void => {
  for (const field of fields) {
    const name = 'name' in field && typeof field.name === 'string' ? field.name : null
    const path = name ? (prefix ? `${prefix}.${name}` : name) : prefix
    if (field.type === 'date') {
      out.push({
        key: path,
        required: field.required === true,
        validate: (field as { validate?: unknown }).validate as ValidateFn | undefined,
      })
      continue
    }
    if ((CONTAINERS as readonly string[]).includes(field.type)) {
      const sub = (field as { fields?: Field[] }).fields
      if (Array.isArray(sub)) collectDateFields(sub, path, out)
      continue
    }
    if (field.type === 'blocks') {
      const blocks = (field as { blocks?: { fields?: Field[] }[] }).blocks
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          if (Array.isArray(block.fields)) collectDateFields(block.fields, path, out)
        }
      }
    }
  }
}

/** Все поля типа `date` всех коллекций проекта. */
const allDateFields = (): DateField[] => {
  const out: DateField[] = []
  for (const collection of COLLECTIONS) {
    const found: DateField[] = []
    collectDateFields(collection.fields ?? [], '', found)
    for (const field of found) out.push({ ...field, key: `${collection.slug}.${field.key}` })
  }
  return out
}

/** Опции проверки — как их передаёт Payload (в `validate` приходит ...field). */
const options = (required: boolean, previousValue?: unknown) => ({
  req: { t: (key: string) => key },
  required,
  previousValue,
})

describe('проверка даты на пути записи коллекции (ADR-0011)', () => {
  it('область гейта не схлопнулась в ноль (страховка на «гейт перестал смотреть»)', () => {
    // Если обход перестанет видеть коллекции (переезд папки, смена экспорта),
    // гейт обязан краснеть, а не молча зеленеть.
    expect(allDateFields().length).toBeGreaterThanOrEqual(25)
  })

  it('каждая дата коллекции — либо клиентская (и проверяется каноном), либо серверная (и перечислена с причиной)', () => {
    const unexplained: string[] = []
    for (const { key, validate } of allDateFields()) {
      if (SERVER_SET_DATES[key]) continue
      if (typeof validate !== 'function') {
        unexplained.push(`${key}: правило не читается (нет проверки поля)`)
        continue
      }
      // Проверка обязана отвергать несуществующую дату — иначе канон не применён.
      const notRealDate = validate('2026-02-30', options(true, '2026-01-01'))
      if (notRealDate === true) {
        unexplained.push(`${key}: несуществующая дата проходит`)
      }
    }
    expect(unexplained).toEqual([])
  })

  it('список серверных дат не устарел (нет полей, которых больше нет)', () => {
    const existing = new Set(allDateFields().map((f) => f.key))
    const stale = Object.keys(SERVER_SET_DATES).filter((key) => !existing.has(key))
    expect(stale).toEqual([])
  })

  it.each(allDateFields().filter((f) => !SERVER_SET_DATES[f.key]))(
    '$key: обязательность поля не потеряна',
    ({ key, required, validate }) => {
      expect(typeof validate, `${key}: у поля нет проверки`).toBe('function')
      if (!validate) return
      // Payload проверяет «поле обязательное» в СВОЕЙ штатной проверке поля, а
      // кастомная проверка её вытесняет. Значит кастомная обязана взять
      // обязательность на себя — иначе required перестаёт проверяться вовсе.
      const empty = validate(undefined, options(required))
      if (required) {
        expect(empty, `${key}: обязательное поле принимается без значения`).not.toBe(true)
      } else {
        expect(empty, `${key}: необязательное поле отвергает пустое значение`).toBe(true)
      }
    },
  )

  it.each(allDateFields().filter((f) => !SERVER_SET_DATES[f.key]))(
    '$key: календарная реальность ловится, настоящая дата проходит',
    ({ key, required, validate }) => {
      expect(typeof validate, `${key}: у поля нет проверки`).toBe('function')
      if (!validate) return
      // «2026-02-30» (30 февраля) не существует: JS разбирает его в 2 марта —
      // тихая подмена даты. Отвергать обязательно.
      expect(
        validate('2026-02-30', options(required, '2026-01-01')),
        `${key}: несуществующая дата проходит`,
      ).not.toBe(true)
      // Настоящая дата проходит — поведение прежнее.
      expect(
        validate('2026-12-31', options(required, '2026-01-01')),
        `${key}: настоящая дата отвергается`,
      ).toBe(true)
      // 29 февраля високосного года — существует.
      expect(
        validate('2024-02-29', options(required, '2026-01-01')),
        `${key}: настоящая дата отвергается`,
      ).toBe(true)
      // НЕИЗМЕНИВШЕЕСЯ значение не судится: Payload проверяет и СОХРАНЁННОЕ
      // значение поля, а судить его нельзя — иначе запись с нестандартной датой
      // стала бы непробиваемой для ЛЮБОЙ правки.
      expect(
        validate('2026-02-30', options(required, '2026-02-30')),
        `${key}: неизменившееся значение судится — запись станет непробиваемой`,
      ).toBe(true)
    },
  )
})
