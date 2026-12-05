import type { CollectionConfig, Field } from 'payload'
import { describe, expect, it } from 'vitest'

import { Announcements } from '@/collections/Announcements'
import { Branches } from '@/collections/Branches'
import { ChatMessages } from '@/collections/ChatMessages'
import { ChatReads } from '@/collections/ChatReads'
import { ChatTopics } from '@/collections/ChatTopics'
import { ChildRegistrations } from '@/collections/ChildRegistrations'
import { Consents } from '@/collections/Consents'
import { Devices } from '@/collections/Devices'
import { Groups } from '@/collections/Groups'
import { LegalDocuments } from '@/collections/LegalDocuments'
import { LegalSignatures } from '@/collections/LegalSignatures'
import { LoginTokens } from '@/collections/LoginTokens'
import { MatchComments } from '@/collections/MatchComments'
import { Matches } from '@/collections/Matches'
import { Notifications } from '@/collections/Notifications'
import { PaymentMessages, PaymentThreads } from '@/collections/PaymentThreads'
import { Players } from '@/collections/Players'
import { QuestionMessages } from '@/collections/QuestionMessages'
import { Questions } from '@/collections/Questions'
import { Rsvps } from '@/collections/Rsvps'
import { Subscriptions } from '@/collections/Subscriptions'
import { TrainingSessions } from '@/collections/TrainingSessions'
import { Users } from '@/collections/Users'

import { SERVER_STAMPED_FIELDS, serverStampedField } from './serverStampedField'

// Гейт «поле-штамп ставит сервер» (ADR-0011: одно правило — одно место).
//
// КЛАСС ДЕФЕКТА. Есть поля, значение которых СЧИТЫВАЕТ сервер и по которым потом
// сверяют: метка волны изменения (`training-sessions.changedAt` — по ней
// coverage считает «приняли N из M»), метка дедупа cron-напоминаний
// (`rsvpReminderSentAt`), «кто записал оплату» (`subscriptions.recordedBy`),
// денорм «филиал на момент оплаты» (`subscriptions.branch` — по нему
// read-скоуп админа филиала отдаёт запись), автор объявления
// (`announcements.author` — по замыслу «не из клиента»).
//
// У таких полей write-защиты НЕ БЫЛО: `access` был объявлен только на чтение
// (или не объявлен вовсе), а значение из тела запроса доходило до базы. Для
// `training-sessions` этого хватило, чтобы сдвинуть метку волны PATCH'ем —
// и coverage обнулялся при живой очереди «непринятого» у родителей; для
// `subscriptions` — чтобы подписать платёж чужим филиалом и чужим человеком
// (у subscriptions write идёт через REST, а access-Where на создании не
// фильтрует — G211).
//
// ГЕЙТ ПОВЕДЕНЧЕСКИЙ, А НЕ ПО ТЕКСТУ: он ВЫЗЫВАЕТ проверку поля и смотрит её
// результат, и сверяет реестр с конфигами коллекций в обе стороны.
//
//  1. поле из реестра — запись закрыта (create/update отвергают значение);
//  2. закрыто оно КАНОНОМ (serverStampedField), а не своей копией правила;
//  3. всё, что закрыто каноном, — в реестре (новое поле не забудем);
//  4. ни одно поле вне реестра не запрещает запись ДАЖЕ ВЛАДЕЛЬЦУ — значит
//     копия правила («create: () => false» в конфиге коллекции) не появилась.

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

/** Владелец сети — тот, кому запись разрешена по правам роли. */
const OWNER = { id: 1, roles: ['owner'], demo: false, branch: null }

type FieldAccessLike = (args: never) => unknown

type FieldInfo = {
  /** Ключ поля: `<slug коллекции>.<путь поля>`. */
  key: string
  access?: { create?: FieldAccessLike; update?: FieldAccessLike }
}

/** Поля, внутри которых живут другие поля. */
const CONTAINERS = ['group', 'array', 'row', 'collapsible', 'tab'] as const

const collectFields = (fields: Field[], prefix: string, out: FieldInfo[]): void => {
  for (const field of fields) {
    const name = 'name' in field && typeof field.name === 'string' ? field.name : null
    const path = name ? (prefix ? `${prefix}.${name}` : name) : prefix
    const info = field as unknown as { access?: FieldInfo['access'] }
    out.push({ key: path, access: info.access })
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

/** Все поля всех коллекций проекта — по ключу `<slug>.<путь>`. */
const allFields = (): Map<string, FieldInfo> => {
  const out = new Map<string, FieldInfo>()
  for (const collection of COLLECTIONS) {
    const found: FieldInfo[] = []
    collectFields(collection.fields ?? [], '', found)
    for (const field of found) out.set(`${collection.slug}.${field.key}`, field)
  }
  return out
}

/** Ключи полей из реестра — `<slug>.<поле>`. */
const registryKeys = (): string[] =>
  Object.entries(SERVER_STAMPED_FIELDS).flatMap(([slug, fields]) =>
    fields.map((field) => `${slug}.${field}`),
  )

/** Поля, запись которых закрыта КАНОНОМ (по конфигам, а не по реестру). */
const canonLockedKeys = (): string[] => {
  const out: string[] = []
  for (const [key, field] of allFields()) {
    if (field.access?.create === serverStampedField) out.push(key)
  }
  return out
}

const callAccess = async (
  access: FieldAccessLike | undefined,
  operation: 'create' | 'update',
): Promise<unknown> => {
  if (!access) return undefined
  return await access({ req: { user: OWNER } } as never)
}

describe('канон «поле-штамп ставит сервер» (ADR-0011)', () => {
  it('реестр не схлопнулся в ноль (страховка на «гейт перестал смотреть»)', () => {
    expect(registryKeys().length).toBeGreaterThanOrEqual(8)
  })

  it.each(registryKeys())('%s: запись закрыта — клиентское значение не доходит', async (key) => {
    const field = allFields().get(key)
    expect(field, `${key}: поля нет в конфиге коллекции`).toBeDefined()
    if (!field) return
    expect(await callAccess(field.access?.create, 'create'), `${key}: create не отвергает`).toBe(false)
    expect(await callAccess(field.access?.update, 'update'), `${key}: update не отвергает`).toBe(false)
  })

  it.each(registryKeys())('%s: заперто КАНОНОМ, а не своей копией правила', (key) => {
    const field = allFields().get(key)
    expect(field, `${key}: поля нет в конфиге коллекции`).toBeDefined()
    expect(field?.access?.create, `${key}: create заперт не каноном`).toBe(serverStampedField)
    expect(field?.access?.update, `${key}: update заперт не каноном`).toBe(serverStampedField)
  })

  it('реестр и конфиги совпадают в обе стороны', () => {
    const registry = [...registryKeys()].sort()
    const locked = [...canonLockedKeys()].sort()
    expect(locked, 'поле, запертое каноном, но не записанное в реестр').toEqual(registry)
  })

  it('вне реестра нет полей, запрещающих запись даже владельцу (копия правила не появилась)', async () => {
    const registry = new Set(registryKeys())
    const offenders: string[] = []
    for (const [key, field] of allFields()) {
      if (registry.has(key)) continue
      if (field.access?.create === undefined) continue
      const denied = await callAccess(field.access.create, 'create')
      if (denied === false) offenders.push(key)
    }
    expect(offenders, 'поле закрыто на запись своей копией правила').toEqual([])
  })
})
