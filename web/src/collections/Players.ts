import type { Access, CollectionConfig } from 'payload'
import { collectionDateValidate } from '@/lib/clientInput'
import { MAX_PLAYER_NAME } from '@/lib/clientText'
import { denyParentWithoutConsent } from '@/lib/consentGate'
import { childAccountWhere, ownChildrenWhere } from '@/lib/ownChildren'

import { adminOrCoachOwnGroup, createInOwnGroup } from '../access/byGroup'
import { cleanupPlayerRelations } from '../hooks/cleanupPlayerRelations'
import { demoGuestLimit } from '../hooks/demoGuestLimit'
import { adminBranchId, adminOrStaffField, branchGroupIds, branchIdsForGroups, coachGroupIds, isChild, isCoach, isFullOwner, isParent, ownerField } from '../access/roles'
import { serverStampedField } from '../access/serverStampedField'
import { branchChildrenWhere } from '../lib/branchChildren'

// Ребёнок (игрок).
//
// ⚠️ 152-ФЗ — МИНИМИЗАЦИЯ (kickoff §4, маркетинговый дифференциатор «никаких СНИЛС»):
//   храним ТОЛЬКО имя + группа + ссылку на контакт родителя (relationship → users).
//   НЕ собираем: даты рождения сверх нужного, фото (MVP), здоровье, адреса,
//   СНИЛС/паспорт. Каждое поле — с заявленной целью.
//
// ⚠️ #015 (write-authz day-1): доступ строго по роли — родитель видит ТОЛЬКО своих
//   детей, тренер — ТОЛЬКО детей своих групп. НЕ «любой authenticated».
const readPlayers: Access = async ({ req }) => {
  const { user } = req
  if (!user) return false
  if (isFullOwner(user)) return true
  // Админ филиала — контент групп своего филиала (M5). Правило «дети филиала»
  // (группы филиала + безгрупповые дети филиала) — канон (lib/branchChildren.ts).
  const branch = adminBranchId(user)
  if (branch != null) {
    const ids = await branchGroupIds(req, branch)
    return branchChildrenWhere([branch], ids)
  }
  if (isCoach(user)) {
    const ids = await coachGroupIds(req, user.id)
    if (!ids.length) return false
    // Филиалы групп тренера — общий канон (access/roles.ts, branchIdsForGroups).
    // Раньше здесь стояла ПОБАЙТНАЯ копия этого правила (тот же find по группам и
    // та же сборка филиалов) — правило надо было искать в двух местах.
    const branches = await branchIdsForGroups(req, ids)
    return branchChildrenWhere(branches, ids)
  }
  if (isParent(user)) {
    // Дети РОДИТЕЛЯ — правило «чьи это дети» (канон lib/ownChildren.ts). Раньше
    // условие было написано здесь своей копией.
    return ownChildrenWhere(user.id)
  }
  if (isChild(user)) return childAccountWhere(user.id)
  return false
}

export const Players: CollectionConfig = {
  slug: 'players',
  labels: {
    singular: 'Ребёнок',
    plural: 'Дети',
  },
  access: {
    create: createInOwnGroup,
    read: readPlayers,
    update: adminOrCoachOwnGroup,
    delete: adminOrCoachOwnGroup,
  },
  admin: {
    defaultColumns: ['name', 'group', 'parent'],
    useAsTitle: 'name',
    description:
      '152-ФЗ: минимизация. Только имя + группа + контакт родителя. Без дат рождения, фото, здоровья, адресов, СНИЛС.',
  },
  hooks: {
    // 152-ФЗ (аудит #057 (c)): родителю без записанного согласия коллекция
    // с данными ребёнка недоступна через REST/GraphQL — UI-гейт обходится
    // адресной строкой и прямым API-вызовом.
    beforeOperation: [denyParentWithoutConsent],
    // адресной строкой и API-вызовом.
    beforeChange: [demoGuestLimit],
    beforeDelete: [cleanupPlayerRelations],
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
      name: 'name',
      type: 'text',
      label: 'Имя ребёнка',
      required: true,
      maxLength: MAX_PLAYER_NAME,
    },
    {
      name: 'dateOfBirth',
      type: 'date',
      label: 'Дата рождения',
      // Канон проверки даты на пути записи коллекции (lib/clientInput.ts): дата
      // вводится человеком (маршрут /account/child-account, админка), и
      // несуществующая дата («2026-02-30») тихо превращалась в 2 марта.
      validate: collectionDateValidate('«Дата рождения» — несуществующая дата'),
      access: { create: ownerField, update: ownerField },
      admin: { description: 'Только для возрастной группы; не показывается участникам чатов.' },
    },
    {
      // Аудит #057 (вектор b): collection-access на update смотрит только на ТЕКУЩУЮ
      // группу документа, поэтому `PATCH /api/players/:id {"parent": …}` от тренера
      // переписывал законного представителя, а `{"group": …}` увозил ребёнка в чужую
      // ветвь. Привязки меняет сервер (/coach/player-group, /account/child-*), из REST
      // клиента — нельзя: admin.readOnly в UI не гейт, нужен access.
      name: 'group',
      type: 'relationship',
      label: 'Группа',
      relationTo: 'groups',
      required: false,
      access: { create: adminOrStaffField, update: adminOrStaffField },
    },
    {
      name: 'branch',
      type: 'relationship',
      label: 'Филиал',
      relationTo: 'branches',
      index: true,
      access: { create: adminOrStaffField, update: adminOrStaffField },
      admin: { description: 'Нужен для ребёнка, которому тренер ещё не назначил группу.' },
    },
    {
      // Лицо законного представителя — запись, которой система доверяет (уведомления,
      // RSVP, вопросы). Меняет только сервер (приглашение/аккаунт ребёнка).
      name: 'parent',
      type: 'relationship',
      label: 'Родитель (контакт)',
      relationTo: 'users',
      access: { create: ownerField, update: ownerField },
      filterOptions: () => ({ roles: { in: ['parent'] } }),
      admin: {
        description:
          'Аккаунт родителя — контакт и адресат уведомлений. Привязывается сам, когда родитель принимает приглашение по ссылке.',
      },
    },
    {
      name: 'account',
      type: 'relationship',
      label: 'Аккаунт ребёнка',
      relationTo: 'users',
      unique: true,
      access: { create: ownerField, update: ownerField },
      filterOptions: () => ({ roles: { in: ['child'] } }),
      admin: { readOnly: true, description: 'Создаётся родителем в разделе «Аккаунт».' },
    },
    {
      // Кнопка генерации ссылки-приглашения родителю (sidebar). Сама привязка —
      // через /join + magic-link (см. lib/auth/invite). Доступ к генерации
      // ограничен на стороне endpoint /auth/invite (staff + своя группа, #015).
      name: 'inviteLink',
      type: 'ui',
      admin: {
        position: 'sidebar',
        components: {
          Field: '@/components/admin/GenerateInviteLink',
        },
      },
    },
  ],
  timestamps: true,
}
