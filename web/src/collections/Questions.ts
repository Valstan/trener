import type { Access, CollectionConfig } from 'payload'
import { MAX_QUESTION_BODY } from '@/lib/clientText'
import { denyParentWithoutConsent } from '@/lib/consentGate'

import { adminOnly } from '../access/adminOnly'
import { collectionReadScope } from '../access/readScope'
import { serverStampedField } from '../access/serverStampedField'
import { cleanupQuestionRelations } from '../hooks/cleanupQuestionRelations'
import { demoGuestLimit } from '../hooks/demoGuestLimit'
import { fanOutQuestion } from '../hooks/fanOutQuestion'

// Вопрос родителя тренеру (M3-PR11) — суррогат чата (kickoff §4/§8). ОДНО сообщение,
// привязанное к группе (опц. к сессии). БЕЗ домена Threads/Messages — полный
// двусторонний чат = M4 (тогда Questions мигрирует в первое сообщение нитки).
//
// Направление обратное M2: адресат — ТРЕНЕР. Поэтому отдельная лёгкая коллекция, а не
// поле в Notifications (та parent-addressed под волны расписания). Своя status-машина
// (new→read→answered) — как ack-инфра, но односторонняя: тренер прочитал/ответил
// (оффлайн/звонком, контакт родителя у него есть). НЕ влияет на coverage (F1).
//
// #015: create — server-only (эндпоинт /parent/question проверяет владение группой
// через ребёнка, overrideAccess). read — scoped: родитель свои (parent==user), тренер
// по своим группам (плоский {group:{in: coachGroupIds}}, G90-safe). update — adminOnly,
// статус двигает эндпоинт тренера (overrideAccess после проверки владения).
// Скоуп чтения — канон (access/readScope.ts): персонал — по своим группам,
// родитель — свои вопросы. Копия этого правила стояла здесь, в QuestionMessages
// и ещё в четырёх коллекциях; теперь она одна.
const readQuestions: Access = async ({ req }) =>
  collectionReadScope(req, req.user, { relation: 'group', parentScope: 'own' })

export const Questions: CollectionConfig = {
  slug: 'questions',
  labels: {
    singular: 'Вопрос тренеру',
    plural: 'Вопросы тренеру',
  },
  access: {
    create: () => false, // только эндпоинт /parent/question (overrideAccess после проверки владения)
    read: readQuestions,
    update: adminOnly, // статус — через эндпоинт тренера (overrideAccess); прямой client-write закрыт
    delete: adminOnly,
  },
  admin: {
    defaultColumns: ['group', 'parent', 'status', 'createdAt'],
    useAsTitle: 'id',
    description: 'Личные вопросы родителей тренеру: родитель спрашивает — тренер читает и отвечает.',
  },
  hooks: {
    // 152-ФЗ (аудит #057 (c)): родителю без записанного согласия коллекция
    // с данными ребёнка недоступна через REST/GraphQL — UI-гейт обходится
    // адресной строкой и прямым API-вызовом.
    beforeOperation: [denyParentWithoutConsent],
    // адресной строкой и API-вызовом.
    afterChange: [fanOutQuestion],
    beforeChange: [demoGuestLimit],
    // M4: реплики нитки — required FK на вопрос; чистим до удаления головы.
    beforeDelete: [cleanupQuestionRelations],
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
      name: 'parent',
      type: 'relationship',
      label: 'Родитель (автор)',
      relationTo: 'users',
      required: true,
      index: true,
      filterOptions: () => ({ roles: { in: ['parent'] } }),
    },
    {
      name: 'group',
      type: 'relationship',
      label: 'Группа',
      relationTo: 'groups',
      required: true,
      index: true,
    },
    {
      name: 'session',
      type: 'relationship',
      label: 'Тренировка (контекст, опц.)',
      relationTo: 'training-sessions',
    },
    {
      name: 'body',
      type: 'textarea',
      label: 'Вопрос',
      required: true,
      maxLength: MAX_QUESTION_BODY,
    },
    {
      name: 'status',
      type: 'select',
      label: 'Статус',
      required: true,
      defaultValue: 'new',
      index: true,
      options: [
        { label: 'Новый', value: 'new' },
        { label: 'Прочитан', value: 'read' },
        { label: 'Отвечен', value: 'answered' },
      ],
      admin: { description: 'new→read→answered. Двигает тренер через инбокс.' },
    },
    {
      name: 'readAt',
      type: 'date',
      label: 'Прочитан в',
      admin: { readOnly: true, position: 'sidebar' },
    },
    {
      name: 'answeredAt',
      type: 'date',
      label: 'Отвечен в',
      admin: { readOnly: true, position: 'sidebar' },
    },
  ],
  timestamps: true,
}
