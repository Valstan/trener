// Чистое правило «кто может завести тему в этой цели» (M9). Вынесено из маршрута
// /chat/topic, чтобы матрица роль×scope проверялась юнит-тестами, а не только руками.
//
// Раньше проверка группы была `allowed.school || groups.includes(...)` — а `school`
// у любого тренера true (общешкольные темы ему разрешены по матрице ролей). Итог:
// первая половина условия съедала вторую, и тренер мог завести тему В ЛЮБОЙ группе
// школы. Здесь scope'ы разведены: school-флаг открывает только school-темы.
//
// owner — всюду; гейт «своя группа у тренера» ещё жёстче этого правила (targets.groups
// у тренера — его СОБСТВЕННЫЕ группы, см. staffScope в access/roles.ts) и живёт в
// guardTopicGroup (beforeValidate).
//
// Сравнение id'ов — по канону (lib/relId.ts, sameId): «id 6» и 6 — один id, и
// разные представления одного id не должны выглядеть как разные значения. Раньше
// здесь стояло `map(String).includes(String(...))` — форма та же, но записана была
// СВОИМ способом в трёх местах проекта, и одна из половин правила (гейт
// guardTopicGroup) считала по-другому — выбор цели проходил, а тема не заводилась.

import { sameId } from './relId'

export type TopicTargets = {
  owner: boolean
  school: boolean
  groups: (string | number)[]
  branches: (string | number)[]
}

export type TopicTarget = {
  scope: 'group' | 'branch' | 'school'
  groupId: number | null
  branchId: number | null
}

export const canCreateTopic = (targets: TopicTargets, input: TopicTarget): boolean => {
  if (targets.owner) return true
  if (input.scope === 'school') return targets.school
  if (input.scope === 'branch')
    return input.branchId != null && targets.branches.some((b) => sameId(b, input.branchId))
  return input.groupId != null && targets.groups.some((g) => sameId(g, input.groupId))
}
