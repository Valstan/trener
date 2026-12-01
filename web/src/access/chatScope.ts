import type { Access, PayloadRequest, Where } from 'payload'

import {
  adminBranchId,
  branchIdsForGroups,
  childGroupIds,
  isChild,
  isCoach,
  isDemo,
  isFullOwner,
  isParent,
  parentGroupIds,
  staffScope,
} from './roles'

// Скоуп чата: кто какие комнаты (темы) видит.
//
// Лестница скоупов персонала — одна (access/roles.ts, staffScope). Здесь только
// ПРОЕКЦИЯ её на «комнату»: scope (group/branch/school) + room (взрослая/детская).
//
// Что было не так (бэклог приёмки, 24.08):
//   • read-скоуп админа филиала строили ОТДЕЛЬНО от гейта создания — и в нём для
//     branch-admin стояло groups: []. Создать групповую тему своего филиала админ
//     мог (гейт разрешал), а прочитать её — нет: тема с scope 'group' не попадала
//     ни в 'school', ни в 'branch'. Ровно тот 404, что описан в бэклоге (п.14);
//   • список целей создания (allowedChatTargets) для тренера отдавал ВСЕ группы
//     филиала, а гейт создания (guardTopicGroup) — только собственные группы
//     тренера. Тренер выбирал группу и получал «Не удалось создать чат.» без
//     объяснения (п.15).
// Обе копии правила заменены общей лестницей staffScope — теперь они совпадают
// по построению, а не по совпадению.

export const chatScopeForUser = async (req: PayloadRequest): Promise<true | Where | false> => {
  const user = req.user
  if (!user) return false
  if (isFullOwner(user)) return true
  if (isChild(user)) {
    const groups = await childGroupIds(req, user.id)
    return groups.length ? { and: [{ scope: { equals: 'group' } }, { group: { in: groups } }, { room: { equals: 'children' } }] } : false
  }
  const adminBranch = adminBranchId(user)
  // Аудит #057 (вектор b): applicant/pending не имеет НИ ОДНОЙ содержательной роли, но
  // доходил до `clauses = [{scope:'school'}]` и получал read+write общешкольного чата
  // (POST /chat/message требует только user). Все read-гейты проекта терминалят на
  // «роль не подошла → false»; здесь такого терминала не было. Теперь он есть:
  // заявитель без подтверждённой роли в чат не входит вовсе.
  if (!adminBranch && !isCoach(user) && !isParent(user)) return false

  // Персонал (админ филиала, тренер) — общая лестница; у родителя своя ось
  // (группы его детей) — она тоже сводится к тем же служебным find'ам.
  const staff = adminBranch != null || isCoach(user) ? await staffScope(req, user) : null
  const groups = staff ? staff.groups : await parentGroupIds(req, user.id)
  const branches = staff ? staff.branches : await branchIdsForGroups(req, groups)

  // D-029: демо-аноним не читает живой чат «Вся школа» — это общий канал живых
  // пользователей, витринному туру там делать нечего (утечка + шум в реальном чате).
  const clauses: Where[] = isDemo(user) ? [] : [{ scope: { equals: 'school' } }]
  if (groups.length) clauses.push(isParent(user)
    ? { and: [{ scope: { equals: 'group' } }, { group: { in: groups } }, { room: { equals: 'adults' } }] }
    : { and: [{ scope: { equals: 'group' } }, { group: { in: groups } }] })
  if (branches.length) clauses.push({ and: [{ scope: { equals: 'branch' } }, { branch: { in: branches } }] })
  return clauses.length ? { or: clauses } : false
}

export const readChatScope: Access = ({ req }) => chatScopeForUser(req)

// Куда персонал может завести тему: группы и филиалы — из общей лестницы
// staffScope, поэтому список совпадает с гейтом создания (guardTopicGroup).
export const allowedChatTargets = async (req: PayloadRequest): Promise<{ groups: (string | number)[]; branches: (string | number)[]; school: boolean }> => {
  const user = req.user
  if (!user || isChild(user) || isParent(user)) return { groups: [], branches: [], school: false }
  if (isFullOwner(user)) return { groups: [], branches: [], school: true }
  const scope = await staffScope(req, user)
  // D-029: демо-тренер не создаёт тему «Вся школа» — она видна живым пользователям
  // и не сносится ночным reseed'ом (осталась бы мусором в реальном чате навсегда).
  return { groups: scope.groups, branches: scope.branches, school: isCoach(user) && !isDemo(user) }
}
