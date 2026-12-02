import type { Payload } from 'payload'

import { relId } from './relId'

// КАНОН «дети групп и их контакты» (ADR-0011: одно правило — одно место).
//
// Правило «прочитать детей указанных групп и разобрать их связи» было написано
// в ДЕВЯТИ местах — каждый со своим find по коллекции players:
//
//   • hooks/fanOutAnnouncement.ts — дети групп охвата → родители-адресаты;
//   • hooks/fanOutMatchChange.ts — дети группы → родители;
//   • hooks/fanOutScheduleChange.ts — дети группы → разбивка по родителю + счётчик
//     детей без родителя;
//   • hooks/fanOutMatchComment.ts — дети группы → родители и аккаунты детей;
//   • lib/chatRecipients.ts (детская комната и взрослая комната) — аккаунты детей
//     и родители;
//   • lib/coverage.ts — дети групп для сводки явки;
//   • collections/Subscriptions.ts — id детей групп для скоупа абонементов;
//   • app/(frontend)/cron/rsvp-reminders/route.ts — дети групп для слотов напоминаний;
//   • lib/demo/seedDemo.ts — id детей групп демо-филиала.
//
// Копии расходились по форме: одни брали группу через `equals`, другие через `in`
// (по списку), лимиты были разными (1000 / 5000 / 10000), а разбор связей
// parent/account повторялся в каждой. Правило надо было искать в девяти местах, а
// новая копия легко могла унаследовать не тот лимит.
//
// Здесь правило одно: прочитать детей групп и разобрать их контакты. Что делать
// с прочитанным — решает вызывающий (у расписания нужен разбив по родителю, у
// комментария к матчу — ещё и аккаунты детей, у сводки явки — счётчики по группам).
//
// Форма условия (`equals` для одной группы, `in` для списка) в копиях расходилась,
// но набор строк у них одинаковый — сверено на dev-БД (2 группы, 8 детей:
// `equals: 6` и `in: [6]` дают один и тот же список). Здесь условие одно: `in`.
//
// ⚠️ ЛИМИТ — часть поведения, а не украшение: он разный у разных мест (1000 в
// фан-аутах, 5000 в cron'е, 10000 у абонементов и объявлений, без лимита в сводке
// явки). Поэтому лимит задаёт вызывающий. НЕ задан — без ограничения (Payload при
// `pagination: false` трактует отсутствие лимита как «все строки»).
export type GroupChild = {
  /** id ребёнка. */
  id: number
  /** Имя ребёнка (players.name). */
  name: string
  /** Группа ребёнка — null, если ребёнка ещё не распределили в группу. */
  groupId: number | null
  /** Аккаунт родителя (players.parent) — null, если родитель ещё не привязан. */
  parentId: number | null
  /** Аккаунт самого ребёнка (players.account) — null, если аккаунта нет. */
  accountId: number | null
}

export const groupChildren = async (
  payload: Payload,
  groupIds: readonly (string | number)[],
  { limit }: { limit?: number } = {},
): Promise<GroupChild[]> => {
  if (!groupIds.length) return []
  const players = await payload.find({
    collection: 'players',
    where: { group: { in: groupIds } },
    depth: 0,
    limit,
    pagination: false,
    overrideAccess: true,
  })
  return players.docs.map((p) => ({
    id: p.id,
    name: p.name,
    groupId: relId((p as { group?: unknown }).group),
    parentId: relId((p as { parent?: unknown }).parent),
    accountId: relId((p as { account?: unknown }).account),
  }))
}

/** Родители детей групп — уникальные, без тех, у кого родитель не привязан. */
export const parentIdsOfGroups = (children: GroupChild[]): number[] => [
  ...new Set(children.map((c) => c.parentId).filter((id): id is number => id != null)),
]
