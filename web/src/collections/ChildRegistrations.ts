import type { Access, CollectionConfig } from 'payload'

import { ownRecordsScope } from '../access/readScope'
import { isFullOwner } from '../access/roles'
import { fanOutRegistration } from '../hooks/fanOutRegistration'
import { collectionDateValidate } from '@/lib/clientInput'
import { MAX_CHILD_NAME, MAX_PARENT_NAME } from '@/lib/clientText'
import { denyParentWithoutConsent } from '@/lib/consentGate'

// Скоуп чтения — канон (access/readScope.ts, ownRecordsScope): владелец видит
// всё, родитель — свои заявки (поле proposedParent), остальные — ничего.
// Раньше правило было написано здесь своей копией; копия в Consents.ts была без
// терминала (не-родителю отдавался фильтр вместо запрета) — значит, копия могла
// разойтись и здесь.
const read: Access = ({ req: { user } }) => ownRecordsScope(user, 'proposedParent')

export const ChildRegistrations: CollectionConfig = {
  slug: 'child-registrations',
  labels: { singular: 'Заявка ребёнка', plural: 'Заявки детей' },
  access: { create: () => false, read, update: () => false, delete: ({ req }) => isFullOwner(req.user) },
  admin: { useAsTitle: 'childName', defaultColumns: ['childName', 'parentName', 'status', 'createdAt'] },
  hooks: {
    // 152-ФЗ (аудит #057 (c)): родителю без записанного согласия коллекция
    // с данными ребёнка недоступна через REST/GraphQL — UI-гейт обходится
    // адресной строкой и прямым API-вызовом.
    beforeOperation: [denyParentWithoutConsent],
    // Пуш на каждом стыке цепочки ребёнок→родитель→группа (см. fanOutRegistration).
    afterChange: [fanOutRegistration],
  },
  fields: [
    { name: 'account', type: 'relationship', relationTo: 'users', required: true, unique: true, index: true },
    { name: 'childName', type: 'text', required: true, maxLength: MAX_CHILD_NAME },
    {
      name: 'dateOfBirth',
      type: 'date',
      required: true,
      validate: collectionDateValidate('«Дата рождения» — несуществующая дата'),
    },
    { name: 'parentName', type: 'text', required: true, maxLength: MAX_PARENT_NAME },
    { name: 'proposedParent', type: 'relationship', relationTo: 'users', index: true, filterOptions: () => ({ roles: { in: ['parent'] } }) },
    { name: 'branch', type: 'relationship', relationTo: 'branches', index: true },
    { name: 'status', type: 'select', required: true, defaultValue: 'owner_review', index: true, options: [
      { label: 'Проверяет владелец', value: 'owner_review' },
      { label: 'Ожидается родитель', value: 'parent_review' },
      { label: 'Подтверждена', value: 'accepted' },
      { label: 'Отклонена', value: 'rejected' },
    ] },
  ],
  timestamps: true,
}
