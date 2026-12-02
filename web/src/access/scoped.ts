import type { Access } from 'payload'

import { isFullOwner } from './roles'

// Скоупинг «только свои записи» по произвольному relationship-полю, ссылающемуся
// на пользователя (#015). Админ — все; остальные — только записи, где <field> == user.id.
//
// Отличие от `adminOrSelf` (который фильтрует по `id` САМОЙ записи, т.е. для коллекции
// users): здесь фильтр по полю-ссылке внутри другой коллекции — `user`/`parent`.
// Критик M2 (M7) специально отметил: переиспользовать adminOrSelf тут НЕЛЬЗЯ —
// он сравнивает id записи, а не значение relationship-поля.
export const selfByField =
  (field: string): Access =>
  ({ req: { user } }) => {
    if (!user) return false
    if (isFullOwner(user)) return true
    return { [field]: { equals: user.id } }
  }

// Подписки на пуш (Devices) — владелец по полю `user`.
export const selfByUser = selfByField('user')

// ⚠️ Здесь НЕТ гейта «владелец по полю parent» (Notifications, Rsvps): он был
// объявлен как `selfByParent`, но ПРОДАКШН-код его не использовал — ни одна
// коллекция его не импортировала, а комментарий утверждал обратное («Уведомления /
// RSVP — адресат по полю parent»). Правило «кто какие записи коллекции читает»
// живёт в каноне access/readScope.ts (там же — персонал по группам/сессиям и
// родитель по своим детям), а этот модуль — только про «свои записи по полю
// user» (Devices, ChatReads). Мёртвый экспорт убран (промт КАРМАНА #765).
