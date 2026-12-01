import type { Payload } from 'payload'

import { relId } from './relId'

// Филиал, по которому идёт платёжный диалог ребёнка: филиал ЕГО ГРУППЫ, а если
// группы нет (или у группы нет филиала) — собственный филиал ребёнка
// (players.branch). Один источник правды для страницы и для маршрута.
//
// Почему это отдельный модуль: правило жило в ДВУХ копиях, и копии разошлись.
// Страница parent/payment-chat брала «филиал группы ?? филиал ребёнка», а маршрут
// payment-chat/message — только «филиал группы». У ребёнка без группы (группу ещё
// не распределили) страница показывала ветку и форму отправки, а отправка уходила
// в 403 «не ваш филиал» — родитель видел форму, которая не работает (бэклог п.16).
export const childBranchId = (player: { group?: unknown; branch?: unknown }): number | null => {
  const group = player.group
  const fromGroup =
    typeof group === 'object' && group !== null
      ? relId((group as { branch?: unknown }).branch)
      : null
  return fromGroup ?? relId(player.branch)
}

// Филиалы, по которым родителю положен платёжный диалог: по всем его детям.
// Читаемость — depth: 1, чтобы был виден филиал группы (players.group.branch).
export const parentBranchIds = async (
  payload: Payload,
  parentId: number,
): Promise<number[]> => {
  const children = await payload.find({
    collection: 'players',
    where: { parent: { equals: parentId } },
    depth: 1,
    limit: 100,
    overrideAccess: true,
  })
  return [
    ...new Set(
      children.docs
        .map((child) => childBranchId(child))
        .filter((id): id is number => id != null),
    ),
  ]
}
