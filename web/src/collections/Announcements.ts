import type { Access, CollectionConfig, Where } from 'payload'
import { MAX_ANNOUNCEMENT_BODY, MAX_ANNOUNCEMENT_TITLE } from '@/lib/clientText'
import { denyParentWithoutConsent } from '@/lib/consentGate'
import { relId } from '@/lib/relId'

import { adminOrCoachOwnGroup, createInOwnGroup } from '../access/byGroup'
import {
  adminBranchId,
  branchGroupIds,
  coachGroupIds,
  isDemo,
  isFullOwner,
  isCoach,
  isParent,
  parentGroupIds,
} from '../access/roles'
import { serverStampedField } from '../access/serverStampedField'
import { demoGuestLimit } from '../hooks/demoGuestLimit'
import { fanOutAnnouncement } from '../hooks/fanOutAnnouncement'

// Объявление тренера группе (M3-PR10) + общесетевые объявления владельца (M5 PR-C,
// docs/m5-design.md §4). Информационный канал поверх ядра M2 — НЕ ack-очередь.
//
// scope: 'group' — классика тренера; 'branch' — владелец в выбранные филиалы
// (поле branches); 'network' — владелец во всю сеть. Не-group создаёт только
// owner (гейт в guardScope — beforeValidate, работает и под overrideAccess).
//
// #015: write — только тренер своей группы (adminOrCoachOwnGroup) или owner;
// read — scoped: свои группы + сетевые + филиальные своего филиала. Филиал
// пользователя берём из users.branch (JWT), без лишних find (G90-safe).
const readAnnouncements: Access = async ({ req }) => {
  const { user } = req
  if (!user) return false
  if (isFullOwner(user)) return true

  // Филиал пользователя — для видимости branch-объявлений.
  const userBranch = (user as { branch?: { id: number } | number | null }).branch
  const userBranchId = relId(userBranch)

  // D-029: демо-юзер не видит сетевые/филиальные объявления живой школы — общий
  // информационный канал живых, витринному туру там делать нечего (утечка).
  const wide: Where[] = isDemo(user) ? [] : [{ scope: { equals: 'network' } }]
  if (!isDemo(user) && userBranchId != null) {
    wide.push({ and: [{ scope: { equals: 'branch' } }, { branches: { in: [userBranchId] } }] })
  }

  // Админ филиала — контент групп своего филиала (M5).
  const branch = adminBranchId(user)
  if (branch != null) {
    const ids = await branchGroupIds(req, branch)
    return { or: [...wide, ...(ids.length ? [{ group: { in: ids } } as Where] : [])] }
  }
  if (isCoach(user)) {
    const ids = await coachGroupIds(req, user.id)
    return { or: [...wide, ...(ids.length ? [{ group: { in: ids } } as Where] : [])] }
  }
  if (isParent(user)) {
    const ids = await parentGroupIds(req, user.id)
    return { or: [...wide, ...(ids.length ? [{ group: { in: ids } } as Where] : [])] }
  }
  return false
}

// Create: скоуп применяется к ЗАПРОШЕННОЙ группе (req.data), потому что на create нет
// документа и Where-фильтр трактуется как «можно» (Г211). Тот же принцип, что
// createInOwnGroup у Players/TrainingSessions/Matches (#015, аудит #057).
const createAnnouncement: Access = async (args) => {
  const { req, data } = args
  if (!req.user) return false
  if (isFullOwner(req.user)) return true
  // Сетевое и филиальное объявление по-прежнему только у полного владельца.
  const scope = (data as { scope?: string } | undefined)?.scope
  if (scope && scope !== 'group') return false
  return createInOwnGroup({ ...args, data }) as boolean | Promise<boolean>
}

// Write: owner — всё; тренер/админ — только групповые своих групп (по полю group).
const writeAnnouncements: Access = async (args) => {
  const { req } = args
  if (isFullOwner(req.user)) return true
  // Тренер/админ не трогают сетевые/филиальные — только scope=group.
  const base = await adminOrCoachOwnGroup(args)
  if (base === true || base === false) return base
  return { and: [{ scope: { equals: 'group' } }, base] }
}

export const Announcements: CollectionConfig = {
  slug: 'announcements',
  labels: {
    singular: 'Объявление',
    plural: 'Объявления',
  },
  access: {
    // Г211 на create: writeAnnouncements возвращает Where, который на create читается
    // как «можно» — тренер создавал объявление в ГРУППЕ ЧУЖОГО филиала (аудит #057,
    // вектор b). Скоуп по запрошенной группе — createAnnouncement (adminOrCoachOwnGroup
    // внутри writeAnnouncements остаётся для update/delete по текущему документу).
    create: createAnnouncement,
    read: readAnnouncements,
    update: writeAnnouncements,
    delete: writeAnnouncements,
  },
  admin: {
    defaultColumns: ['title', 'scope', 'group', 'publishedAt', 'triggersPush'],
    useAsTitle: 'title',
    description: 'Новости тренера группе / владельца сети. Не ack-очередь. Пуш — только по флагу.',
  },
  hooks: {
    // 152-ФЗ (аудит #057 (c)): родителю без записанного согласия коллекция
    // с данными ребёнка недоступна через REST/GraphQL — UI-гейт обходится
    // адресной строкой и прямым API-вызовом.
    beforeOperation: [denyParentWithoutConsent],
    // адресной строкой и API-вызовом.
    afterChange: [fanOutAnnouncement],
    beforeChange: [demoGuestLimit],
    beforeValidate: [
      // Гейт охвата (M5): scope≠group и pinned может выставить только владелец.
      // beforeValidate работает и на server-mediated путях с overrideAccess.
      async ({ data, req }) => {
        if (!data) return data
        const scope = data.scope ?? 'group'
        if ((scope !== 'group' || data.pinned) && !isFullOwner(req?.user)) {
          throw new Error('Сетевые/филиальные и закреплённые объявления создаёт только владелец')
        }
        if (scope === 'group' && data.group == null) {
          throw new Error('Групповому объявлению нужна группа')
        }
        if (scope === 'branch' && !(Array.isArray(data.branches) && data.branches.length)) {
          throw new Error('Филиальному объявлению нужен список филиалов')
        }
        return data
      },
    ],
  },
  fields: [
    // D-029: лимит 5 сущностей на демо-посетителя. Ставится ТОЛЬКО хуком
    // demoGuestLimit (field-access режет только клиентский ввод).
    {
      name: 'demoGuest',
      type: 'checkbox',
      defaultValue: false,
      admin: { hidden: true },
      access: { create: serverStampedField, update: serverStampedField },
    },
    {
      name: 'author',
      type: 'relationship',
      label: 'Автор',
      relationTo: 'users',
      // Автор = текущий пользователь на создании (тренер). Не из клиента.
      //
      // ⚠️ Запись закрыта (канон «поле-штамп ставит сервер»,
      // access/serverStampedField.ts): write-защиты не было, и `POST
      // /api/announcements` с присланным `author` проходил — объявление
      // подписывалось чужим человеком. Значение по умолчанию (текущий
      // пользователь) и серверные пути (маршрут /coach/announcement, сид) — как
      // было: они и так ставят автора сами.
      defaultValue: ({ req }) => req?.user?.id,
      access: { create: serverStampedField, update: serverStampedField },
      admin: { readOnly: true, position: 'sidebar' },
      filterOptions: () => ({ roles: { in: ['owner', 'admin', 'coach'] } }),
    },
    // ── M5 PR-C: охват объявления ──
    {
      name: 'scope',
      type: 'select',
      label: 'Охват',
      required: true,
      defaultValue: 'group',
      index: true,
      options: [
        { label: 'Группа', value: 'group' },
        { label: 'Выбранные филиалы', value: 'branch' },
        { label: 'Вся сеть', value: 'network' },
      ],
      admin: {
        description: 'Филиалы/сеть — только владелец. Группа — классическое объявление тренера.',
      },
    },
    {
      name: 'branches',
      type: 'relationship',
      label: 'Филиалы',
      relationTo: 'branches',
      hasMany: true,
      admin: {
        condition: (data) => data?.scope === 'branch',
        description: 'Кому адресовано при охвате «Выбранные филиалы».',
      },
    },
    {
      name: 'pinned',
      type: 'checkbox',
      label: 'Закрепить (баннер)',
      defaultValue: false,
      admin: {
        description: 'Закреплённое объявление показывается сверху ленты. Только владелец.',
      },
    },
    {
      name: 'group',
      type: 'relationship',
      label: 'Группа',
      relationTo: 'groups',
      // required снят в M5: у branch/network объявлений группы нет (валидация —
      // в guardScope beforeValidate). НЕ required в схеме — иначе FK-грабля G149.
      index: true,
      admin: {
        condition: (data) => (data?.scope ?? 'group') === 'group',
      },
    },
    {
      name: 'title',
      type: 'text',
      label: 'Заголовок',
      required: true,
      maxLength: MAX_ANNOUNCEMENT_TITLE,
    },
    {
      name: 'body',
      type: 'textarea',
      label: 'Текст',
      required: true,
      maxLength: MAX_ANNOUNCEMENT_BODY,
      admin: {
        description: '152-ФЗ: массовая рассылка — без персональных данных детей в тексте.',
      },
    },
    {
      name: 'triggersPush',
      type: 'checkbox',
      label: 'Уведомить пушем',
      defaultValue: false,
      admin: {
        description: 'best-effort, normal-приоритет. Пуш уходит ОДИН раз — на создании (granularity §6).',
      },
    },
    {
      name: 'publishedAt',
      type: 'date',
      label: 'Опубликовано',
      defaultValue: () => new Date().toISOString(),
      index: true,
      admin: { readOnly: true, position: 'sidebar' },
    },
  ],
  timestamps: true,
}
