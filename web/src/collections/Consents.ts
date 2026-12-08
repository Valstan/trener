import type { Access, CollectionConfig } from 'payload'

import { adminOnly } from '../access/adminOnly'
import { ownRecordsScope } from '../access/readScope'
import { adminOrStaffField, hasRole, isParent } from '../access/roles'
import { CONSENT_POLICY_VERSION } from '../lib/consent'
import { relId, sameId } from '../lib/relId'

// Согласие родителя/законного представителя на обработку ПДн ребёнка (152-ФЗ).
// ← Sabantuy Registrations.ts, ужесточено для детских данных.
//
// 152-ФЗ §5.3: согласие — отдельный осознанный акт (не чекбокс в оферте). Фиксируем:
// личность согласующего (parent), охваченных детей (players), версию текста
// (policyVersion, паттерн G7 `_v`), подтверждение представительства (staff), момент
// (timestamps). Полноценный UX «отдельной бумагой» — PR3; здесь — модель и хранение.
//
// #015: read закрыт (admin + сам родитель); правка/удаление — только админ
// (согласие — юридическая запись, не редактируется задним числом обычными ролями).
//
// Скоуп — канон (access/readScope.ts, ownRecordsScope): владелец видит всё,
// родитель — свои согласия, ВСЕ ОСТАЛЬНЫЕ — ничего.
//
// Раньше здесь стояла СВОЯ копия этого правила — и она была БЕЗ терминала:
// владельцу отдавалось `true`, а любому другому аутентифицированному (тренер,
// ребёнок, заявитель, админ филиала) — Where «consents.parent = мой id». То есть
// коллекция 152-ФЗ отдавала не-родителю фильтр вместо запрета, и согласие,
// ошибочно адресованное не-родителю (createConsent для owner/admin роль цели
// НЕ проверяет), читалось этим не-родителем — вместе со списком детей (ПДн).
// Проектная доктрина — «все read-гейты терминалят на «роль не подошла → false»»
// (access/chatScope.ts, access/readScope.test.ts); здесь терминала не было.
const readConsents: Access = ({ req: { user } }) => ownRecordsScope(user, 'parent')

// #015: согласие — юридическая запись «родитель X дал согласие за детей Y».
// Поэтому create требует права на САМОГО родителя: родитель — только на себя,
// персонал (живой owner/admin) — без ограничения. Раньше было `Boolean(user)`:
// через REST `POST /api/consents` согласие мог создать кто угодно за любого
// родителя (152-ФЗ-контур, аудит #015).
const createConsent: Access = ({ req: { user }, data }) => {
  if (!user) return false
  if (hasRole(user, 'owner', 'admin')) return true
  if (!isParent(user)) return false
  const raw = (data as { parent?: unknown } | undefined)?.parent
  const parentId = relId(raw)
  // «согласие — только на самого родителя» — по канону сравнения id'ов
  // (lib/relId.ts, sameId). Раньше стояло `parentId === relId(user.id)` — своя
  // форма того же правила: приведённые к числу id'ы сравнивались мимо канона.
  // Обе стороны здесь уже числа (id разобран каноном relId), поэтому поведение
  // прежнее — меняется только форма.
  if (parentId == null) return false
  return sameId(parentId, user.id)
}

export const Consents: CollectionConfig = {
  slug: 'consents',
  labels: {
    singular: 'Согласие (152-ФЗ)',
    plural: 'Согласия (152-ФЗ)',
  },
  access: {
    create: createConsent,
    read: readConsents,
    update: adminOnly,
    delete: adminOnly,
  },
  admin: {
    defaultColumns: ['parent', 'players', 'policyVersion', 'createdAt'],
    useAsTitle: 'parent',
    description:
      'Юридическая запись согласия на обработку ПДн ребёнка (152-ФЗ). Доступ — только персонал и сам родитель.',
  },
  fields: [
    {
      name: 'parent',
      type: 'relationship',
      label: 'Родитель / законный представитель',
      relationTo: 'users',
      required: true,
      filterOptions: () => ({ roles: { in: ['parent'] } }),
    },
    {
      name: 'players',
      type: 'relationship',
      label: 'Дети, на которых даётся согласие',
      relationTo: 'players',
      hasMany: true,
    },
    {
      name: 'consentGiven',
      type: 'checkbox',
      label: 'Согласие на обработку персональных данных дано',
      required: true,
      validate: (value: unknown) =>
        value === true || 'Без согласия на обработку персональных данных продолжить нельзя.',
      admin: {
        description: 'Обязательно. Осознанное согласие законного представителя ребёнка.',
      },
    },
    {
      name: 'confirmedRepresentative',
      type: 'checkbox',
      label: 'Подтверждено: согласующий — законный представитель ребёнка',
      defaultValue: false,
      // Служебное поле: подтверждает персонал. Родитель при self-create его не задаёт
      // (значение отбрасывается, применяется defaultValue false).
      access: {
        create: adminOrStaffField,
        update: adminOrStaffField,
      },
      admin: {
        position: 'sidebar',
      },
    },
    {
      name: 'policyVersion',
      type: 'text',
      label: 'Версия политики/согласия',
      required: true,
      defaultValue: CONSENT_POLICY_VERSION,
      admin: {
        position: 'sidebar',
        description: 'Версия текста согласия/политики на момент подписания (G7 `_v`).',
      },
    },
  ],
  timestamps: true,
}
