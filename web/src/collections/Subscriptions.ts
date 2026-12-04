import type { Access, CollectionConfig, Where } from 'payload'
import { isRealClientDateChange } from '@/lib/clientInput'
import { MAX_PAYMENT_NOTE } from '@/lib/clientText'
import { denyParentWithoutConsent } from '@/lib/consentGate'

import {
  adminBranchId,
  branchGroupIds,
  isCoach,
  isFullOwner,
  isParent,
} from '../access/roles'
import { demoGuestLimit } from '../hooks/demoGuestLimit'
import { stampSubscription } from '../hooks/stampSubscription'
import { branchChildrenIds } from '../lib/branchChildren'
import { MAX_PAYMENT_AMOUNT, paidRangeValid } from '../lib/paymentInput'

// Абонемент ребёнка (M8, видение v2 §3.4): запись «оплачено с/по + сумма».
// Журнальная модель: продление = НОВАЯ запись (историю оплат не переписываем),
// актуальный статус выводится из записи с максимальным paidUntil. Статусы
// (активен / заканчивается / просрочен) — вычисляются на экранах по датам,
// в БД не хранятся (нечему протухать).
//
// Деньги ЧЕРЕЗ приложение не ходят: это учётная таблица + помощник оплаты
// (реквизиты филиала на /parent/payments). Ведут владелец («бухгалтер» = owner,
// решение 2026-07-26) и админ филиала; тренер оплату не видит; родитель — своих.
// 152-ФЗ: только ребёнок+период+сумма, никаких платёжных данных родителя.

// Правило «дети филиала» (группы филиала + безгрупповые дети филиала) — канон
// (lib/branchChildren.ts); здесь берём его плоский список id.

export const readSubscriptions: Access = async ({ req }) => {
  const { user } = req
  if (!user) return false
  if (isFullOwner(user)) return true
  const branch = adminBranchId(user)
  if (branch != null) {
    // Дети моего филиала — по канону. Раньше здесь брались ТОЛЬКО дети ГРУПП
    // филиала, и безгрупповые дети в скоуп не попадали: админ записывал им оплату
    // (маршрут /coach/payment и хук stampSubscription это разрешают), а увидеть
    // запись не мог — на экране «Оплата» ребёнок показывался как «оплата не
    // отмечена», а платёж не попадал в «Собрано за месяц». Скоуп ЗАПИСИ шире
    // скоупа ЧТЕНИЯ — это и был дефект.
    const groupIds = await branchGroupIds(req, branch)
    const ids = await branchChildrenIds(req.payload, [branch], groupIds)
    if (!ids.length) return false
    // Вторая ветка — денорм «филиал на момент оплаты» (его штампует
    // stampSubscription): платёж, записанный моим филиалом, остаётся виден
    // моему филиалу, даже если ребёнка перевели в другую группу (денорм ради
    // этого и нужен: «перевод ребёнка не переписывает историю выручки
    // филиалов»). Чужие филиалы сюда не попадают — ветка pinned на свой филиал.
    const where: Where = { or: [{ player: { in: ids } }, { branch: { equals: branch } }] }
    return where
  }
  if (isParent(user)) {
    // Родитель — абонементы СВОИХ детей (плоский список id, G90-safe).
    const own = await req.payload.find({
      collection: 'players',
      where: { parent: { equals: user.id } },
      depth: 0,
      limit: 100,
      pagination: false,
      overrideAccess: true,
    })
    const ids = own.docs.map((p) => p.id)
    if (!ids.length) return false
    const where: Where = { player: { in: ids } }
    return where
  }
  return false
}

// СОЗДАЮТ записи владелец и админ филиала (в границах филиала). Дети без группы
// тоже в скоупе админа — по player.branch (раньше они были видимы в списке, но
// запись оплаты по ним отбивалась 403).
const createSubscriptions: Access = async ({ req }) => {
  const { user } = req
  if (!user) return false
  if (isFullOwner(user)) return true
  const branch = adminBranchId(user)
  if (branch != null) {
    // Тот же список детей филиала, что и в read — скоуп ЗАПИСИ и скоуп ЧТЕНИЯ
    // не должны расходиться (иначе «записал, но не вижу»).
    const groupIds = await branchGroupIds(req, branch)
    const ids = await branchChildrenIds(req.payload, [branch], groupIds)
    const where: Where = {
      or: [...(ids.length ? [{ player: { in: ids } }] : []), { branch: { equals: branch } }],
    }
    return where
  }
  return false
}

// Правка/удаление — ТОЛЬКО владелец: журнал оплат админ филиала не переписывает
// (создать может, стереть след — нет; «кто её потом стёр» должно иметь ответ).
const ownerOnly: Access = ({ req }) => isFullOwner(req.user)

export const Subscriptions: CollectionConfig = {
  slug: 'subscriptions',
  labels: {
    singular: 'Абонемент',
    plural: 'Абонементы',
  },
  access: {
    create: createSubscriptions,
    delete: ownerOnly,
    read: readSubscriptions,
    update: ownerOnly,
  },
  admin: {
    defaultColumns: ['player', 'paidFrom', 'paidUntil', 'amount', 'recordedBy'],
    description:
      'Учёт оплат абонементов. Продление = новая запись; статус выводится по датам. Правка/удаление — только владелец (журнал).',
    hidden: ({ user }) => isCoach(user as unknown as { roles?: string[] | null }),
  },
  hooks: {
    // 152-ФЗ (аудит #057 (c)): родителю без записанного согласия коллекция
    // с данными ребёнка недоступна через REST/GraphQL — UI-гейт обходится
    // адресной строкой и прямым API-вызовом.
    beforeOperation: [denyParentWithoutConsent],
    // адресной строкой и API-вызовом.
    // Штамп «кто записал» + денорм филиала + G211-гейт границы админа;
    // лимит демо-посетителя — до штампа, чтобы не тратить find'ы на отказ.
    beforeChange: [demoGuestLimit, stampSubscription],
  },
  fields: [
    // D-029: лимит 5 сущностей на демо-посетителя. Ставится ТОЛЬКО хуком
    // demoGuestLimit (field-access режет только клиентский ввод).
    {
      name: 'demoGuest',
      type: 'checkbox',
      defaultValue: false,
      admin: { hidden: true },
      access: { create: () => false, update: () => false },
    },
    {
      name: 'player',
      type: 'relationship',
      label: 'Ребёнок',
      relationTo: 'players',
      required: true,
      index: true,
      // ⚠️ G149-класс: required relationship = NOT NULL FK × ON DELETE SET NULL.
      // Удаление ребёнка чистит его абонементы в cleanupPlayerRelations.
    },
    {
      name: 'paidFrom',
      type: 'date',
      label: 'Оплачено с',
      // Календарная реальность — по канону (lib/clientInput.ts). Проверки не было
      // вовсе: маршрут /coach/payment проверял каноном только «оплачено по», а
      // «оплачено с» разбиралось через Date.parse — и «2026-02-30» (30 февраля)
      // проходило и ТИХО превращалось в 2 марта в журнале оплат.
      validate: (value: unknown, { previousValue }: { previousValue?: unknown }) =>
        isRealClientDateChange(value, previousValue) || '«Оплачено с» — несуществующая дата',
    },
    {
      name: 'paidUntil',
      type: 'date',
      label: 'Оплачено по',
      required: true,
      index: true,
      validate: (
        value: unknown,
        {
          siblingData,
          previousValue,
        }: { siblingData: { paidFrom?: string | null }; previousValue?: unknown },
      ) => {
        if (typeof value !== 'string' && !(value instanceof Date)) return true // required проверит сам
        // Календарная реальность — по канону (lib/clientInput.ts). На пути «значение
        // уже в базе» (правка записи в админке Payload, REST-PATCH) правило было
        // только «порядок двух дат», а несуществующая дата проходила и тоже тихо
        // становилась 2 марта.
        if (!isRealClientDateChange(value, previousValue)) return '«Оплачено по» — несуществующая дата'
        const until = value instanceof Date ? value.toISOString() : value
        return paidRangeValid(siblingData?.paidFrom ?? null, until) || '«Оплачено с» не может быть позже «оплачено по»'
      },
    },
    {
      name: 'amount',
      type: 'number',
      label: 'Сумма, ₽',
      min: 0,
      // Потолок ловит опечатку «лишний ноль»: у цен групп/филиалов он был, у сумм — нет.
      max: MAX_PAYMENT_AMOUNT,
    },
    {
      name: 'note',
      type: 'text',
      label: 'Заметка',
      maxLength: MAX_PAYMENT_NOTE,
      admin: {
        description: 'Например: «перенос из-за болезни», «скидка на второго ребёнка».',
      },
    },
    {
      // Денорм филиала НА МОМЕНТ записи (штампует stampSubscription): перевод
      // ребёнка между группами (#111) не переписывает историю выручки филиалов.
      name: 'branch',
      type: 'relationship',
      label: 'Филиал (на момент оплаты)',
      relationTo: 'branches',
      index: true,
      admin: { readOnly: true, position: 'sidebar' },
    },
    {
      // Кто отметил оплату (штампует stampSubscription из req.user).
      name: 'recordedBy',
      type: 'relationship',
      label: 'Кто записал',
      relationTo: 'users',
      index: true,
      admin: { readOnly: true, position: 'sidebar' },
    },
  ],
  timestamps: true,
}
