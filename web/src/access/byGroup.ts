import type { Access } from 'payload'

import { hasRole, isFullOwner, staffScope } from './roles'

// Запись/удаление записей, привязанных к группе (Players, TrainingSessions):
// владелец — все; филиальный админ — записи групп СВОЕГО филиала (M5); тренер —
// только записи СВОИХ групп (по полю group). Остальные — нет.
// Фильтры — плоскими списками id (не вложенный relationship-where — критик M2 H2).
//
// Лестница скоупов — одна (access/roles.ts, staffScope). Раньше эти два гейта
// копировали её сами (adminBranchId + branchGroupIds/coachGroupIds) — и могли
// разойтись с гейтом создания темы (hooks/guardTopicGroup.ts), из-за чего
// список целей и список запрещённых цетей жили по разным правилам (бэклог п.15).
export const adminOrCoachOwnGroup: Access = async ({ req }) => {
  const { user } = req
  if (!user) return false
  const scope = await staffScope(req, user)
  if (scope.all) return true
  if (!scope.groups.length) return false
  return { group: { in: scope.groups } }
}

// Создание записи, привязанной к группе (Players, TrainingSessions): та же
// скоуп-логика, что update/delete, но применённая к ЗАПРОШЕННОЙ группе —
// на create нет документа для Where-фильтра, поэтому проверяем req.data.group.
// Без этого REST `POST /api/players` / `POST /api/training-sessions` открывал
// запись в чужую группу любому owner/admin/coach (аудит #015).
export const createInOwnGroup: Access = async ({ req, data }) => {
  const { user } = req
  if (!user) return false
  if (!hasRole(user, 'owner', 'admin', 'coach')) return false
  // Живой владелец сети — любая группа (в том числе запись без указанной группы).
  if (isFullOwner(user)) return true
  const raw = (data as { group?: unknown } | undefined)?.group
  const groupId =
    raw != null && typeof raw === 'object'
      ? (raw as { id?: string | number }).id
      : (raw as string | number | null | undefined)
  if (groupId == null) return false
  const scope = await staffScope(req, user)
  return scope.groups.some((id) => String(id) === String(groupId))
}
