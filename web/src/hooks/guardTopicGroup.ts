import type { CollectionBeforeValidateHook } from 'payload'

import { scopeHasGroup } from '@/lib/groupScope'
import { relId, sameId } from '@/lib/relId'

import { isFullOwner, staffScope } from '../access/roles'

// Гейт «тема заводится только в СВОЮ цель» (M9, скоупы M9.5).
//
// ⚠️ Почему хук, а не одно лишь `access.create`. Access-функция, вернувшая Where,
// ограничивает выборку — но на СОЗДАНИИ фильтровать нечего, и Payload читает такой
// ответ просто как «можно». Проверено вживую 30.07: тренер филиала «Вятские Поляны»
// создал тему в группе «Малмыжа» и получил 200. Та же грабля уже обходилась вручную
// в /coach/session и /coach/match — здесь закрываем её на уровне коллекции, чтобы
// дыра не открылась заново через REST или админку.
//
// Скоупы: group → своя группа (тренер) / группа своего филиала (админ);
// branch → филиал своих групп (тренер) / свой филиал (админ); school → границу
// «кто вообще может» держат маршрут и access (владелец/тренер по матрице ролей).
//
// Лестница скоупов — одна (access/roles.ts, staffScope). Раньше гейт копировал её
// сам, а список целей создания (access/chatScope.ts, allowedChatTargets) считался
// по ДРУГОЙ копии: тренеру отдавали все группы филиала, а гейт разрешал только
// его собственные — выбор проходил, а тема не заводилась («Не удалось создать
// чат.», бэклог п.15). Теперь обе стороны читают один и тот же источник.
//
// Без `req.user` (служебные пути с overrideAccess — сид, миграции данных) не мешаем:
// там вызывающий и так действует от имени системы. Server-mediated маршруты обязаны
// передавать `user` в payload.create — иначе гейт слеп (см. /chat/topic).
export const guardTopicGroup: CollectionBeforeValidateHook = async ({ data, req, originalDoc }) => {
  if (!data) return data
  const user = req?.user
  // isFullOwner, не isOwner: демо-владелец (roles:['owner']) должен скоупиться демо-филиалом
  // через ветку adminBranchId внутри staffScope, иначе заводил бы темы в живых группах (D-029/#166).
  if (!user || isFullOwner(user)) return data

  const scope = data.scope ?? originalDoc?.scope ?? 'group'
  if (scope === 'school') return data

  const staff = await staffScope(req, user)

  if (scope === 'branch') {
    const branchRaw = data.branch ?? originalDoc?.branch
    const branchId = relId(branchRaw)
    if (branchId == null) throw new Error('У темы филиала должен быть филиал')
    // Сравнение — по канону id'ов (lib/relId.ts, sameId): «id 6» и 6 — один id.
    if (!staff.branches.some((b) => sameId(b, branchId))) {
      throw new Error('Тему можно завести только в своём филиале')
    }
    return data
  }

  const groupId = data.group ?? originalDoc?.group
  const id = relId(groupId)
  if (id == null) throw new Error('У темы должна быть группа')

  // «Эта группа — в скоупе персонала» — канон (lib/groupScope.ts, scopeHasGroup).
  // Раньше здесь стояла его копия со СТРОГИМ сравнением (`staff.groups.includes(id)`),
  // тогда как родственный канон выбора цели (lib/chatTopicScope.ts) и две копии
  // правила записи (access/byGroup.ts, lib/groupScope.ts) считают приведённые к
  // строке значения. Две половины ОДНОГО правила считали по-разному: при id,
  // пришедшем строкой, выбор цели проходил, а тема не заводилась («Не удалось
  // создать чат.») — ровно тот класс, что уже чинили для демо-владельца
  // (access/demoReadScope.test.ts: «чтение было строго уже записи»).
  //
  // Строгость сравнения здесь была не «усилением» гейта, а расхождением форм:
  // канон id'ов проекта прямо говорит, что разные представления одного id не
  // должны выглядеть как разные значения. Гейт не ослаблен — ложное совпадение
  // невозможно (6 и '6' — один и тот же id).
  if (!scopeHasGroup(staff, id)) {
    throw new Error('Тему можно завести только в своей группе')
  }
  return data
}
