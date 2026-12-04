import type { CollectionAfterChangeHook } from 'payload'

import type { Announcement } from '../payload-types'
import { branchGroupIdsFor } from '@/access/roles'
import { buildAnnouncementMessage } from '../lib/push/message'
import { pushToUsers } from '../lib/push/fanout'
import { groupChildren, parentIdsOfGroups } from '../lib/groupChildren'
import { relId } from '../lib/relId'

// Фан-аут объявления (afterChange). В ОТЛИЧИЕ от фан-аута расписания (M2) НЕ создаёт
// Notifications и НЕ влияет на coverage «N из M»: ров — только изменения расписания
// (F1, kickoff §1). Объявление живёт лентой на /parent; здесь — только best-effort
// пуш-ускоритель поверх, и ТОЛЬКО когда автор явно попросил (`triggersPush`).
//
// M5 PR-C: охваты. scope=group — родители группы (как в M3); scope=branch —
// родители детей всех групп выбранных филиалов; scope=network — всей сети.
// Владелец шлёт такое осознанно → granularity-правило (kickoff §6) соблюдено:
// пуш только на create и только по флагу, normal-приоритет.
//
// Best-effort (R5): обёрнуто в try/catch, не валит сохранение. G90: служебные find —
// overrideAccess. 152-ФЗ R4: payload пуша без ПДн (buildAnnouncementMessage).
export const fanOutAnnouncement: CollectionAfterChangeHook<Announcement> = async ({ doc, operation, req }) => {
  if (operation !== 'create') return doc // правка/republish не шлёт пуш повторно
  if (!doc.triggersPush) return doc // автор не просил пуш — только лента

  const { payload } = req
  const scope = doc.scope ?? 'group'

  try {
    // Группы-адресаты по охвату.
    let groupIds: (string | number)[] = []
    if (scope === 'group') {
      const groupId = relId(doc.group)
      if (groupId == null) return doc
      groupIds = [groupId]
    } else {
      const branchIds =
        scope === 'branch'
          ? (doc.branches ?? []).map((b) => relId(b)).filter((v): v is number => v != null)
          : null // network — все филиалы
      if (branchIds) {
        // Группы выбранных филиалов — по канону «группы филиала(ов)»
        // (access/roles.ts): своя копия этого запроса стояла здесь.
        groupIds = await branchGroupIdsFor({ payload }, branchIds)
      } else {
        // network — все группы сети.
        const groups = await payload.find({
          collection: 'groups',
          where: {},
          depth: 0,
          limit: 1000,
          pagination: false,
          overrideAccess: true,
        })
        groupIds = groups.docs.map((g) => g.id)
      }
      if (!groupIds.length) return doc
    }

    // Родители-адресаты = родители детей затронутых групп (канон — lib/groupChildren.ts).
    const children = await groupChildren(payload, groupIds, { limit: 10000 })

    // Сбор родителей — тоже канон (`parentIdsOfGroups`): раньше здесь стояла своя
    // вторая реализация того же правила (Set + цикл по c.parentId). Поведение
    // прежнее — та же выборка в том же порядке, — но правило теперь одно.
    const parentIds = parentIdsOfGroups(children)

    const message = buildAnnouncementMessage()
    const { pushed } = await pushToUsers(payload, parentIds, message, {
      context: { announcementId: doc.id },
      errorText: '[announce] пуш не отправлен (лента не затронута)',
    })

    payload.logger.info(
      `[announce] объявление ${doc.id} (${scope}, групп: ${groupIds.length}): пуш ${pushed}/${parentIds.length} родителям`,
    )
  } catch (err) {
    payload.logger.error({ err, announcementId: doc.id }, '[announce] фан-аут объявления упал')
  }

  return doc
}
