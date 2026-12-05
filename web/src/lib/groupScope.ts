import type { Payload } from 'payload'

import { staffScope, type StaffScope } from '@/access/roles'
import { sameId } from '@/lib/relId'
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

// КАНОН «группа в скоупе персонала» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО. Ответ на вопрос «эта группа — в скоупе этого персонала?» — один:
//   • владелец сети (scope.all) — ЛЮБАЯ группа;
//   • админ филиала и демо-владелец/демо-админ — группы СВОЕГО филиала;
//   • тренер — свои группы;
//   • группа не задана (null) — НИКАКАЯ (у такой записи просто нет группы, за
//     которой стоит персонал).
//
// Правило было написано в ЧЕТЫРЁХ местах, и формы сравнения разошлись:
//
//   • access/byGroup.ts (createInOwnGroup) — `scope.groups.some((id) =>
//     String(id) === String(groupId))`;
//   • lib/groupScope.ts (staffCanManageGroup) — тот же `String()`-сравнение;
//   • lib/coverage.ts (coachCanSeeSession) — `scope.groups.includes(relId(...))`,
//     то есть СТРОГОЕ сравнение (`===` внутри includes);
//   • hooks/guardTopicGroup.ts (гейт «тема заводится только в своей группе») —
//     тоже `staff.groups.includes(id)`, СТРОГОЕ.
//
// Чем это грозит. Канон id'ов проекта (lib/relId.ts) говорит прямо: «Сравнение
// id'ов в проекте — числовое, поэтому разные представления одного id не должны
// выглядеть как разные значения». То есть 6 и '6' — ОДИН id. Две копии это
// учитывают, две — нет.
//
// И вот что из этого получается. Строгие копии стоят в РЕШЕНИЯХ ЗАПИСИ:
//
//   • hooks/guardTopicGroup.ts — создание темы чата в группе;
//   • lib/coverage.ts — экран coverage тренера (и /coach/coverage).
//
// а нормализованные — в разрешении ЗАПИСИ в записи коллекций:
//
//   • access/byGroup.ts, lib/groupScope.ts.
//
// Родственный канон chat-темы (lib/chatTopicScope.ts, canCreateTopic) — выбор
// цели при создании темы — считает в НОРМАЛИЗОВАННОЙ форме (`map(String).
// includes(String(...))`). То есть две половины ОДНОГО правила (что выбирает цель
// и что разрешает её завести) считали по-разному, и при id, пришедшем строкой,
// выбор проходил, а тема не заводилась — «Не удалось создать чат.», ровно тот
// класс, что уже чинили для демо-владельца (access/demoReadScope.test.ts:
// «чтение было строго уже записи»).
//
// На текущих данных (Postgres отдаёт числовые id) расхождение ЛАТЕНТНОЕ и
// поведение прежнее. Но правило, написанное в четырёх местах, разойтись может
// тихо и в любую сторону.
//
// Теперь правило одно здесь, и читают его все четыре. Сравнение — приведённое к
// строке (канон id'ов, lib/relId.ts, sameId): 6 и '6' — один id, ложное
// совпадение невозможно, гейт не ослаблен.
//
// Гейт на возврат копии — lib/groupScope.gates.test.ts.
export const scopeHasGroup = (
  scope: StaffScope,
  groupId: string | number | null | undefined,
): boolean => {
  if (scope.all) return true
  if (groupId == null) return false
  return scope.groups.some((id) => sameId(id, groupId))
}

export const staffCanManageGroup = async (
  payload: Payload,
  user: Pick<User, 'id' | 'roles' | 'branch' | 'demo'>,
  groupId: string | number,
): Promise<boolean> => {
  const scope = await staffScope({ payload }, user)
  return scopeHasGroup(scope, groupId)
}
