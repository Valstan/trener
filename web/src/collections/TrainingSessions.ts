import type { Access, CollectionConfig } from 'payload'
import { denyParentWithoutConsent } from '@/lib/consentGate'

import { adminOrCoachOwnGroup, createInOwnGroup } from '../access/byGroup'
import {
  adminOrStaffField,
  coachGroupIds,
  adminBranchId,
  branchGroupIds,
  isFullOwner,
  isCoach,
  isParent,
  parentGroupIds,
} from '../access/roles'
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
const readSessions: Access = async ({ req }) => {
  const { user } = req
  if (!user) return false
  if (isFullOwner(user)) return true
  // Админ филиала — контент групп своего филиала (M5).
  const branch = adminBranchId(user)
  if (branch != null) {
    const ids = await branchGroupIds(req, branch)
    if (!ids.length) return false
    return { group: { in: ids } }
  }
  if (isCoach(user)) {
    const ids = await coachGroupIds(req, user.id)
    if (!ids.length) return false
    return { group: { in: ids } }
  }
  if (isParent(user)) {
    const ids = await parentGroupIds(req, user.id)
    if (!ids.length) return false
    return { group: { in: ids } }
  }
  return false
}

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
      access: { create: () => false, update: () => false },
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
      admin: {
        date: { pickerAppearance: 'dayAndTime' },
      },
    },
    {
      name: 'endDate',
      type: 'date',
      label: 'Окончание',
      admin: {
        date: { pickerAppearance: 'dayAndTime' },
      },
    },
    {
      name: 'location',
      type: 'text',
      label: 'Место проведения',
      maxLength: 200,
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
      maxLength: 500,
    },
    // ─── Diff-трекинг изменения (заполняет хук trackSessionChange, PR5) ──────────
    // Служебные поля: фиксируют ЧТО и КОГДА реально изменилось, чтобы фан-аут
    // сработал только на значимую правку (granularity-гард, kickoff §6) и чтобы
    // показать родителю «перенос с X на Y». read field-locked на staff — родителю
    // diff отдаёт inbox-эндпоинт (PR6) уже готовым текстом (152-ФЗ: минимизация).
    {
      name: 'changedFields',
      type: 'json',
      label: 'Изменённые поля',
      access: { read: adminOrStaffField },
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
      access: { read: adminOrStaffField },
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
      access: { read: adminOrStaffField },
      admin: { readOnly: true, hidden: true },
    },
    {
      name: 'prevLocation',
      type: 'text',
      label: 'Прежнее место',
      access: { read: adminOrStaffField },
      admin: { readOnly: true, hidden: true },
    },
    {
      // Дедуп cron-напоминаний RSVP: окно 48 ч при ежедневном таймере перекрывает
      // два прогона — без отметки родитель получал одно и то же напоминание дважды.
      // Одна отметка на сессию: прогон, накрывший сессию, ставит метку и больше
      // её не трогает (см. cron/rsvp-reminders + sessionNeedsReminder).
      name: 'rsvpReminderSentAt',
      type: 'date',
      label: 'RSVP-напоминание отправлено',
      index: true,
      access: { read: adminOrStaffField },
      admin: { readOnly: true, hidden: true },
    },
  ],
  timestamps: true,
}
