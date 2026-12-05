import type { Access, CollectionConfig } from 'payload'
import { MAX_REPLY_BODY } from '@/lib/clientText'
import { denyParentWithoutConsent } from '@/lib/consentGate'

import { adminOnly } from '../access/adminOnly'
import { collectionReadScope } from '../access/readScope'
import { serverStampedField } from '../access/serverStampedField'
import { demoGuestLimit } from '../hooks/demoGuestLimit'
import { fanOutQuestionReply } from '../hooks/fanOutQuestionReply'

// Сообщение в нитке «вопрос тренеру» — двусторонний чат M4 (kickoff §4/§8).
// Questions остаётся головой нитки (его body = первое сообщение, миграции данных
// нет); здесь — ответы тренера и последующие реплики родителя.
//
// Денормализация group/parent с головы нитки (проставляет reply-эндпоинт) — чтобы
// read-scope был плоским, как у Questions (G90-safe, без join-запросов по relationship).
//
// #015: create — server-only (/coach|/parent/question/[id]/reply проверяют владение,
// overrideAccess). author НЕ required намеренно: FK-грабля required-rel = NOT NULL ⨯
// ON DELETE SET NULL (см. cleanupUserRelations) — при удалении аккаунта тренера его
// реплики остаются в нитке родителя с author=null (рендер по authorRole).
// Скоуп чтения — канон (access/readScope.ts): персонал — по своим группам,
// родитель — свои реплики. Копия этого правила стояла здесь и в Questions
// (обе — «по группе», поле parent денормировано с головы нитки); теперь она одна.
const readMessages: Access = async ({ req }) =>
  collectionReadScope(req, req.user, { relation: 'group', parentScope: 'own' })

export const QuestionMessages: CollectionConfig = {
  slug: 'question-messages',
  labels: {
    singular: 'Сообщение в переписке',
    plural: 'Переписка с тренером',
  },
  access: {
    create: () => false, // только reply-эндпоинты (overrideAccess после проверки владения)
    read: readMessages,
    update: adminOnly,
    delete: adminOnly,
  },
  admin: {
    defaultColumns: ['question', 'authorRole', 'createdAt'],
    useAsTitle: 'id',
    description: 'Переписка внутри вопроса: сам вопрос — в разделе «Вопросы», здесь — ответы и реплики.',
  },
  hooks: {
    // 152-ФЗ (аудит #057 (c)): родителю без записанного согласия коллекция
    // с данными ребёнка недоступна через REST/GraphQL — UI-гейт обходится
    // адресной строкой и прямым API-вызовом.
    beforeOperation: [denyParentWithoutConsent],
    // адресной строкой и API-вызовом.
    afterChange: [fanOutQuestionReply],
    beforeChange: [demoGuestLimit],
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
      name: 'question',
      type: 'relationship',
      label: 'Нитка (вопрос)',
      relationTo: 'questions',
      required: true,
      index: true,
    },
    {
      name: 'group',
      type: 'relationship',
      label: 'Группа (денорм.)',
      relationTo: 'groups',
      required: true,
      index: true,
    },
    {
      name: 'parent',
      type: 'relationship',
      label: 'Родитель нитки (денорм.)',
      relationTo: 'users',
      required: true,
      index: true,
      filterOptions: () => ({ roles: { in: ['parent'] } }),
    },
    {
      name: 'author',
      type: 'relationship',
      label: 'Автор',
      relationTo: 'users',
      // не required: SET NULL при удалении аккаунта автора (см. шапку файла)
    },
    {
      name: 'authorRole',
      type: 'select',
      label: 'Кто написал',
      required: true,
      options: [
        { label: 'Родитель', value: 'parent' },
        { label: 'Тренер', value: 'coach' },
      ],
    },
    {
      name: 'body',
      type: 'textarea',
      label: 'Сообщение',
      required: true,
      maxLength: MAX_REPLY_BODY,
    },
  ],
  timestamps: true,
}
