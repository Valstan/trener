import type { CollectionConfig, FieldAccess } from 'payload'

import { collectionDateValidate, collectionNumberValidate } from '@/lib/clientInput'
import { sameId } from '@/lib/relId'

import { adminOnly } from '../access/adminOnly'
import { adminBranchId, isDemo, isFullOwner, ownerField } from '../access/roles'

// Реквизиты оплаты филиала на чтение: своему админу филиала и живому владельцу.
// Всё остальное (родитель, тренер, другой филиал) — нет. Экраны платежей и реквизитов
// читают филиал через server-mediated путь с overrideAccess, поэтому на них гейт не
// влияет; он закрывает REST-канал, где read отдавал реквизиты ВСЕХ живых филиалов
// (аудит #057, вектор b).
const branchRequisitesField: FieldAccess = ({ req: { user }, id }) => {
  if (!user) return false
  if (isFullOwner(user)) return true
  const branch = adminBranchId(user)
  if (branch == null || id == null) return false
  // Сравнение id'ов — по канону (lib/relId.ts, sameId): «id 6» и 6 — один id.
  // Раньше здесь стояло `Number(branch) === Number(id)`, а Number() сводил разные
  // представления к числу (пустая строка → 0, '07' → 7) — то есть сравнение было
  // ЛОЖЕ канона: '07' и 7 выглядели одним id.
  return sameId(branch, id)
}

// Филиал сети (M5, docs/m5-design.md §1) — верхняя граница видимости: участник
// живёт в одном филиале, контент наследует филиал через groups.branch.
// CRUD — только владелец; читают все вошедшие (списки/переключатель филиала).
export const Branches: CollectionConfig = {
  slug: 'branches',
  labels: {
    singular: 'Филиал',
    plural: 'Филиалы',
  },
  access: {
    create: adminOnly,
    delete: adminOnly,
    // Обе стороны изоляции D-029: демо видит ТОЛЬКО демо-филиал, живые не видят демо
    // («ФК Звёздочка» не всплывает в переключателе родителя). Живой owner видит всё —
    // ему демо-филиал нужен для присмотра.
    read: ({ req: { user } }) => {
      if (!user) return false
      if (isDemo(user)) return { isDemo: { equals: true } }
      if (isFullOwner(user)) return true
      return { isDemo: { not_equals: true } }
    },
    update: adminOnly,
  },
  admin: {
    defaultColumns: ['name', 'city', 'active'],
    useAsTitle: 'name',
  },
  fields: [
    {
      name: 'name',
      type: 'text',
      label: 'Название',
      required: true,
      maxLength: 120,
    },
    {
      name: 'city',
      type: 'text',
      label: 'Город',
      maxLength: 120,
    },
    {
      type: 'collapsible',
      label: 'Оператор персональных данных',
      admin: {
        description:
          'Оператор — сама школа. Платформа обрабатывает данные по её поручению. Документы становятся действующими после заполнения карточки и подписания договора поручения.',
        initCollapsed: true,
      },
      fields: [
        {
          name: 'operatorName',
          type: 'text',
          label: 'Полное наименование / ФИО ИП',
          maxLength: 240,
        },
        {
          name: 'operatorLegalForm',
          type: 'text',
          label: 'Организационно-правовая форма',
          maxLength: 120,
        },
        { name: 'operatorInn', type: 'text', label: 'ИНН', maxLength: 12 },
        { name: 'operatorAddress', type: 'textarea', label: 'Почтовый адрес', maxLength: 500 },
        { name: 'operatorEmail', type: 'email', label: 'Email по вопросам ПДн' },
        { name: 'operatorPhone', type: 'text', label: 'Телефон', maxLength: 40 },
        {
          name: 'operatorResponsiblePerson',
          type: 'text',
          label: 'Ответственный за обработку ПДн',
          maxLength: 240,
        },
        {
          name: 'processorAgreementSignedAt',
          type: 'date',
          label: 'Договор поручения подписан',
          // Канон проверки даты на пути записи коллекции (lib/clientInput.ts):
          // дату вводит владелец в админке, и несуществующая дата тихо
          // превращалась в другую (30 февраля → 2 марта).
          validate: collectionDateValidate('«Договор поручения подписан» — несуществующая дата'),
          admin: { date: { pickerAppearance: 'dayOnly' } },
        },
        {
          name: 'rknNotifiedAt',
          type: 'date',
          label: 'Уведомление РКН подано школой',
          validate: collectionDateValidate('«Уведомление РКН подано школой» — несуществующая дата'),
          admin: {
            date: { pickerAppearance: 'dayOnly' },
            description: 'Справочная дата. Уведомление подаёт школа-оператор, не платформа.',
          },
        },
      ],
    },
    {
      name: 'paymentDetails',
      type: 'textarea',
      label: 'Реквизиты оплаты',
      maxLength: 2000,
      // Аудит #057 (вектор b): read коллекции отдаёт любому вошедшему ВСЕ живые
      // филиалы (нужно для переключателя — хватает id/name), а вместе с ними и
      // реквизиты оплаты чужих филиалов. Экраны родителя/тренера читают филиал
      // server-mediated (overrideAccess) — им гейт не мешает, он режет REST-канал.
      // Реквизиты ОПЕРАТОРА (ИНН, адрес, ответственный) остаются публичными: 152-ФЗ
      // требует их обнародования, их же показывает публичная страница /privacy.
      access: { read: branchRequisitesField },
      admin: {
        description:
          'Реквизиты и инструкция для родителей: куда и как платить, сколько стоит абонемент. Показываются родителю на экране «Оплата».',
      },
    },
    {
      name: 'monthlyFee',
      type: 'number',
      label: 'Абонемент на месяц, ₽',
      min: 0,
      max: 1000000,
      // Проверка — по канону числа (lib/clientInput.ts): «это вообще число»,
      // обязательность и границы. Штатная проверка Payload пропускала мусор по
      // существу (`true`, `[]`) — и запись падала уже на БД (500 вместо 400).
      validate: collectionNumberValidate(),
      admin: {
        description:
          'Цена по умолчанию для всех групп филиала. Родитель видит её как «к оплате», когда абонемент кончается или уже просрочен. У отдельной группы цену можно задать свою.',
      },
    },
    {
      name: 'paymentUrl',
      type: 'text',
      label: 'Ссылка на форму оплаты',
      maxLength: 500,
      admin: {
        description: 'Необязательно: ссылка/QR-цель, открывающая форму оплаты с реквизитами.',
      },
    },
    {
      name: 'active',
      type: 'checkbox',
      label: 'Действующий',
      defaultValue: true,
      admin: {
        description: 'Снять галочку = закрыть филиал, не удаляя его историю.',
      },
    },
    {
      name: 'isDemo',
      type: 'checkbox',
      label: 'Демо-филиал',
      defaultValue: false,
      access: { create: ownerField, update: ownerField },
      admin: {
        description: 'Витрина D-029: содержимое пересевается ночью, живым пользователям не показывается.',
      },
    },
  ],
  timestamps: true,
}
