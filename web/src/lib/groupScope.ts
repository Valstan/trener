import type { Payload } from 'payload'

import { staffScope } from '@/access/roles'
import type { User } from '@/payload-types'

// Скоуп персонала над группой — одна лестница для всех server-mediated роутов
// (D-029 / #166, 23.08.2026): живой владелец — любая группа; admin и ДЕМО-owner/admin —
// только группы своего филиала (adminBranchId); тренер — только свои (coaches ∋ user).
//
// Почему не `if (!isOwner(user))`: демо-владелец формально owner, и такой гейт
// пропускал его к группам ЖИВЫХ филиалов (тренировки, объявления, матчи → пуши
// живым родителям). access.create с Where Payload не фильтрует (G211), роуты пишут
// с overrideAccess — значит, эта проверка и есть граница. Лестница — та же, что у
// coachCanSeeSession (lib/coverage.ts) и у чата (access/chatScope.ts): читается
// staffScope (access/roles.ts), а не копия правила в этом файле.
export const staffCanManageGroup = async (
  payload: Payload,
  user: Pick<User, 'id' | 'roles' | 'branch' | 'demo'>,
  groupId: string | number,
): Promise<boolean> => {
  const scope = await staffScope({ payload }, user)
  if (scope.all) return true
  return scope.groups.some((id) => String(id) === String(groupId))
}
