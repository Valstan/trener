import type { Access, CollectionConfig } from 'payload'
import { collectionDateValidate } from '@/lib/clientInput'
import { MAX_SESSION_LOCATION, MAX_SESSION_NOTE } from '@/lib/clientText'
import { denyParentWithoutConsent } from '@/lib/consentGate'

import { adminOrCoachOwnGroup, createInOwnGroup } from '../access/byGroup'
import { collectionReadScope } from '../access/readScope'
import { adminOrStaffField } from '../access/roles'
import { serverStampedField } from '../access/serverStampedField'
import { cleanupSessionRelations } from '../hooks/cleanupSessionRelations'
import { demoGuestLimit } from '../hooks/demoGuestLimit'
import { fanOutScheduleChange } from '../hooks/fanOutScheduleChange'
import { guardSessionRange } from '../hooks/guardSessionRange'
import { revalidateSchedule, revalidateScheduleDelete } from '../hooks/revalidateSchedule'
import { trackSessionChange } from '../hooks/trackSessionChange'

// Тренировка (запись расписания). ← Sabantuy Events.ts + поле `status`.
//
// `status` драйвит атомарный сценарий M2: planned → changed|cancelled создаёт
// Notification всем затронутым родителям → high-priority пуш → сбор ack → coverage.
//
// #015: тренер видит/правит только сессии своих групп; родитель — только расписание
// групп своих детей.
// Скоуп чтения — канон (access/readScope.ts): персонал — по своим группам,
// родитель — группы СВОИХ детей (у тренировки нет поля parent).
const readSessions: Access = async ({ req }) =>
  collectionReadScope(req, req.user, { relation: 'group', parentScope: 'childGroups' })

export const TrainingSessions: CollectionConfig = {
  slug: 'training-sessions',
  labels: {
    singular: 'Тренировка',
    plural: 'Расписание',
  },
  access: {
    create: createInOwnGroup,
    read: readSessions,
    update: adminOrCoachOwnGroup,
    delete: adminOrCoachOwnGroup,
  },
  admin: {
    defaultColumns: ['group', 'startDate', 'status', 'location'],
    useAsTitle: 'startDate',
  },
  // M2-ядро: diff-трекинг правки (beforeChange) → фан-аут уведомлений + ISR
  // (afterChange) → каскадная чистка связей при удалении (afterDelete).
  // Подробности и решения критика — docs/m2-core-design.md.
  hooks: {
    // 152-ФЗ (аудит #057 (c)): родителю без записанного согласия коллекция
    // с данными ребёнка недоступна через REST/GraphQL — UI-гейт обходится
    // адресной строкой и прямым API-вызовом.
    beforeOperation: [denyParentWithoutConsent],
    // Инвариант «окончание позже начала» — на всех путях записи тренировки
    // (маршрут, админка, прямой REST-PATCH): разбор входа проверял пару только
    // там, где обе даты приходили в одном запросе (hooks/guardSessionRange.ts).
    beforeChange: [guardSessionRange, demoGuestLimit, trackSessionChange],
    afterChange: [fanOutScheduleChange, revalidateSchedule],
    // cleanup — beforeDelete (FK SET NULL ⨯ NOT NULL: чистим детей до удаления родителя).
    beforeDelete: [cleanupSessionRelations],
    afterDelete: [revalidateScheduleDelete],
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
      // Аудит #057 (вектор b): `PATCH /api/training-sessions/:id {"group": <чужая>}`
      // проходил update-гейт (он смотрит на ТЕКУЩУЮ группу) и переносил тренировку
      // в чужую ветвь, а fanOut затем слал пуш родителям чужой группы.
      name: 'group',
      type: 'relationship',
      label: 'Группа',
      relationTo: 'groups',
      required: true,
      access: { create: adminOrStaffField, update: adminOrStaffField },
    },
    {
      name: 'startDate',
      type: 'date',
      label: 'Начало',
      required: true,
      // Канон проверки даты на пути записи коллекции (lib/clientInput.ts). На
      // маршрутах (/coach/session) правило уже было, а на пути «правка через
      // админку Payload / REST-PATCH» — нет: «2026-02-30» (30 февраля) JS
      // разбирает в 2 марта, и тренировка тихо уезжала на другую дату (пуши
      // родителям уходили на неё).
      validate: collectionDateValidate('«Начало» — несуществующая дата'),
      admin: {
        date: { pickerAppearance: 'dayAndTime' },
      },
    },
    {
      name: 'endDate',
      type: 'date',
      label: 'Окончание',
      // Тот же канон, что у «Начала»: окончание — тоже дата, которую вводит
      // человек, и несуществующая дата (30 февраля) тихо становилась 2 марта.
      validate: collectionDateValidate('«Окончание» — несуществующая дата'),
      admin: {
        date: { pickerAppearance: 'dayAndTime' },
      },
    },
    {
      name: 'location',
      type: 'text',
      label: 'Место проведения',
      maxLength: MAX_SESSION_LOCATION,
    },
    {
      name: 'status',
      type: 'select',
      label: 'Статус',
      required: true,
      defaultValue: 'planned',
      options: [
        { label: 'Запланирована', value: 'planned' },
        { label: 'Изменена', value: 'changed' },
        { label: 'Отменена', value: 'cancelled' },
      ],
      admin: {
        position: 'sidebar',
        description: 'Изменение или отмена сразу рассылает уведомление родителям группы.',
      },
    },
    {
      name: 'note',
      type: 'textarea',
      label: 'Заметка тренера',
      maxLength: MAX_SESSION_NOTE,
    },
    // ─── Diff-трекинг изменения (заполняет хук trackSessionChange, PR5) ──────────
    // Служебные поля: фиксируют ЧТО и КОГДА реально изменилось, чтобы фан-аут
    // сработал только на значимую правку (granularity-гард, kickoff §6) и чтобы
    // показать родителю «перенос с X на Y». read field-locked на staff — родителю
    // diff отдаёт inbox-эндпоинт (PR6) уже готовым текстом (152-ФЗ: минимизация).
    //
    // ⚠️ И ЗАПИСЬ ТОЖЕ ЗАКРЫТА (канон «поле-штамп ставит сервер»,
    // access/serverStampedField.ts): write-защиты у этих полей не было, и
    // `PATCH /api/training-sessions/:id {"changedAt": "<любое>"}` тренером своей
    // группы писал метку волны, которую считает сервер. Coverage сверяет
    // уведомления с `session.changedAt` ⇒ сдвинутая метка обнуляла «приняли N
    // из M», а prev* («было → стало») подделывалась тем же PATCH'ем.
    {
      name: 'changedFields',
      type: 'json',
      label: 'Изменённые поля',
      access: {
        read: adminOrStaffField,
        create: serverStampedField,
        update: serverStampedField,
      },
      admin: {
        readOnly: true,
        position: 'sidebar',
        description: 'Список реально изменившихся полей последней волны (служебное).',
      },
    },
    {
      name: 'changedAt',
      type: 'date',
      label: 'Изменено в (волна)',
      index: true,
      access: {
        read: adminOrStaffField,
        create: serverStampedField,
        update: serverStampedField,
      },
      admin: {
        readOnly: true,
        position: 'sidebar',
        description: 'Метка последней значимой правки. Coverage и снимок в Notifications.changedAt.',
      },
    },
    {
      name: 'prevStartDate',
      type: 'date',
      label: 'Прежнее начало',
      access: {
        read: adminOrStaffField,
        create: serverStampedField,
        update: serverStampedField,
      },
      admin: { readOnly: true, hidden: true },
    },
    {
      name: 'prevLocation',
      type: 'text',
      label: 'Прежнее место',
      access: {
        read: adminOrStaffField,
        create: serverStampedField,
        update: serverStampedField,
      },
      admin: { readOnly: true, hidden: true },
    },
    {
      // Дедуп cron-напоминаний RSVP: окно 48 ч при ежедневном таймере перекрывает
      // два прогона — без отметки родитель получал одно и то же напоминание дважды.
      // Одна отметка на сессию: прогон, накрывший сессию, ставит метку и больше
      // её не трогает (см. cron/rsvp-reminders + sessionNeedsReminder).
      //
      // Запись закрыта (канон «поле-штамп ставит сервер»): снятая метка = повторные
      // напоминания, поставленная = напоминание не уйдёт вовсе.
      name: 'rsvpReminderSentAt',
      type: 'date',
      label: 'RSVP-напоминание отправлено',
      index: true,
      access: {
        read: adminOrStaffField,
        create: serverStampedField,
        update: serverStampedField,
      },
      admin: { readOnly: true, hidden: true },
    },
  ],
  timestamps: true,
}
