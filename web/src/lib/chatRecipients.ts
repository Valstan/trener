import type { Payload } from 'payload'

import type { Group } from '@/payload-types'

import { branchGroupIds } from '@/access/roles'
import { groupCoachIds } from './coaches'
import { readByIdOrNull } from './dbRead'
import { groupChildren } from './groupChildren'
import { relId } from './relId'

// Кому уходит пуш о новом сообщении чата — по СКОУПУ и КОМНАТЕ темы.
//
// Две дыры, которые это закрывает (аудит 09.08):
//   • branch/school-темы не пушили НИКОМУ: фан-аут выходил на `group == null`,
//     то есть общешкольный чат был беззвучным;
//   • детская комната пушила РОДИТЕЛЯМ (комната им закрыта на чтение — открыв
//     приложение, они не находили ничего нового), а сами дети не получали пуш
//     никогда: в адресатах учитывался только player.parent.
//
// Возвращает id пользователей; автора исключает вызывающий.
export type TopicScope = 'group' | 'branch' | 'school'
export type TopicRoom = 'adults' | 'children'

export const chatRecipients = async (
  payload: Payload,
  topic: { scope?: TopicScope | null; room?: TopicRoom | null; group?: unknown; branch?: unknown },
): Promise<number[]> => {
  const scope: TopicScope = topic.scope ?? 'group'
  const room: TopicRoom = topic.room ?? 'adults'
  const recipients = new Set<number>()

  // Детская комната существует только у групповых тем (parseTopicCreate это
  // гарантирует): адресаты — аккаунты детей группы + тренеры (модерация).
  if (room === 'children') {
    const groupId = relId(topic.group)
    if (groupId == null) return []
    const [group, children] = await Promise.all([
      // Сбой базы — НЕ «группы нет»: причина в журнале (канон lib/dbRead.ts).
      // Раньше `.catch(() => null)` молча убирал тренеров из адресатов детской
      // комнаты (модерация без уведомлений), и по журналу это было не видно.
      readByIdOrNull<Group>(
        payload,
        { collection: 'groups', id: groupId },
        {
          context: { groupId },
          errorText: '[chat] группа не прочиталась — тренеры не получили уведомление',
        },
      ),
      groupChildren(payload, [groupId], { limit: 1000 }),
    ])
    for (const c of children) {
      if (c.accountId != null) recipients.add(c.accountId)
    }
    for (const coachId of groupCoachIds(group)) {
      recipients.add(coachId)
    }
    return [...recipients]
  }

  // Взрослая комната: набор групп зависит от скоупа.
  let groupIds: (string | number)[] = []
  if (scope === 'group') {
    const groupId = relId(topic.group)
    if (groupId == null) return []
    groupIds = [groupId]
  } else if (scope === 'branch') {
    const branchId = relId(topic.branch)
    if (branchId == null) return []
    // Группы филиала — по канону «группы филиала(ов)» (access/roles.ts): своя копия
    // этого запроса стояла здесь.
    groupIds = await branchGroupIds({ payload }, branchId)
    // Персонал филиала — по ТОЙ ЖЕ лестнице, которую читают гейт создания темы
    // (hooks/guardTopicGroup.ts) и read-скоуп (access/chatScope.ts): staffScope.
    //   • админ филиала — по users.branch (adminBranchId);
    //   • тренер — по СВОИМ группам; тренеры групп филиала добавляются ниже
    //     (groupCoachIds — канон lib/coaches.ts).
    //
    // Раньше здесь стоял СВОЙ запрос «users.branch = филиал И роль admin/coach».
    // Для АДМИНА он совпадает с лестницей, а для ТРЕНЕРА — нет: лестница берёт
    // филиалы тренера из ЕГО ГРУПП (branchIdsForGroups), и users.branch у тренера
    // канон не читает вовсе (adminBranchId требует isAdmin). Расхождение давало
    // адресата, который не может открыть тему: тренер с users.branch = X, у
    // которого нет групп в X, попадал в пуш о филиальной теме X — а read-скоуп
    // (chatScopeForUser) ему эту тему не давал (у него branches = []).
    //
    // ИНВАРИАНТ, который теперь выполняется: адресат пуша о теме ⊆ тот, кто может
    // её открыть. Тренер филиала адресатом остаётся — по своим группам.
    const admins = await payload.find({
      collection: 'users',
      where: { and: [{ branch: { equals: branchId } }, { roles: { in: ['admin'] } }] },
      depth: 0,
      limit: 500,
      pagination: false,
      overrideAccess: true,
    })
    for (const u of admins.docs) recipients.add(u.id)
  } else {
    // school: все подтверждённые взрослые сети (родители и персонал).
    const users = await payload.find({
      collection: 'users',
      where: { and: [{ status: { equals: 'approved' } }, { roles: { in: ['owner', 'admin', 'coach', 'parent'] } }] },
      depth: 0,
      limit: 5000,
      pagination: false,
      overrideAccess: true,
    })
    for (const u of users.docs) recipients.add(u.id)
    return [...recipients]
  }

  if (groupIds.length) {
    const [groups, children] = await Promise.all([
      payload.find({
        collection: 'groups',
        where: { id: { in: groupIds } },
        depth: 0,
        limit: 1000,
        pagination: false,
        overrideAccess: true,
      }),
      groupChildren(payload, groupIds, { limit: 5000 }),
    ])
    for (const g of groups.docs) {
      for (const coachId of groupCoachIds(g)) {
        recipients.add(coachId)
      }
    }
    for (const c of children) {
      if (c.parentId != null) recipients.add(c.parentId)
    }
  }

  return [...recipients]
}
