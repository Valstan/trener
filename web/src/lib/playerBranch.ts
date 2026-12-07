import type { Payload } from 'payload'

import type { Group } from '@/payload-types'
import { readByIdOrNull } from './dbRead'
import { relId } from './relId'
import { relObject } from './relObject'

// КАНОН «филиал ребёнка» (ADR-0011: одна реализация правила, читают все).
//
// Правило: филиал ребёнка = филиал ЕГО ГРУППЫ, а если группы нет (или у группы нет
// филиала) — собственный филиал ребёнка (players.branch).
//
// Правило было написано в ЧЕТЫРЁХ местах — своими словами:
//   • hooks/stampSubscription.ts — филиал записи об оплате (денорм на момент записи);
//   • lib/auth/invite.ts — филиал аккаунта родителя после привязки ребёнка;
//   • app/(frontend)/auth/invite/route.ts — филиал, по которому выдаётся приглашение;
//   • app/(frontend)/coach/payments/player/[id]/page.tsx — экран оплат ребёнка.
// Плюс чистая часть правила жила в lib/paymentBranch.ts (childBranchId) — там, где
// филиал считался для платёжного диалога родителя.
//
// ⚠️ ПЯТЫМ потребителем оказался app/(frontend)/coach/player-group/route.ts —
// перевод ребёнка в группу. Он посчитал «филиал ребёнка» по СОБСТВЕННОМУ полю
// `players.branch` (мимо канона), и это стоило рабочего перевода: у ребёнка, уже
// состоящегося в группе, `players.branch` ПУСТ (поле нужно только безгрупповым), а
// сравнение «филиал целевой группы ≠ филиал ребёнка» было истинно ВСЕГДА ⇒ 403.
// Перевести ребёнка в группу мог только владелец сети; тренер и админ филиала —
// нет (промт КАРМАНА #1143). Теперь маршрут читает канон, а обе границы перевода
// вынесены в чистый модуль lib/playerGroupMove.ts.
//
// Смысл у копий был один, но форма разная: у одних группа грузилась отдельным
// findByID, у других — пачкой; откат при сбое чтения группы («не нашли группу →
// филиал ребёнка») был прописан в каждой копии своей строкой. Правило надо было
// искать в пяти местах, а новая копия легко могла унаследовать не тот откат.
//
// Теперь правило одно здесь: чистая часть (`playerBranchId` — группа уже загружена)
// и полная (`resolvePlayerBranch` — группа пришла числом при depth: 0, её догружаем).
//
// ОТКАТ ПРИ СБОЕ (сохранён из всех копий): если группу не удалось прочитать — берём
// собственный филиал ребёнка. Отсутствие группы не должно оставлять филиал
// неизвестным там, где он у ребёнка.
//
// Откат СОХРАНЁН, но причина больше не теряется: читаем через канон
// (lib/dbRead.ts) — сбой базы попадает в журнал, а «группы нет» остаётся штатным
// молчанием. Раньше `.catch(() => null)` делал оба случая одинаковыми.

/** Чистая часть правила: филиал группы ?? филиал ребёнка. */
export const playerBranchId = (
  player: { group?: unknown; branch?: unknown } | null | undefined,
): number | null => {
  // Заполненная связь — по канону (lib/relObject.ts): раньше здесь стоял свой
  // разбор `typeof group === 'object' && group !== null`. Группа, пришедшая id'ом
  // (depth: 0), — не заполненная связь: филиал считается по `player.branch`.
  const fromGroup = relId(relObject<{ branch?: unknown }>(player?.group)?.branch)
  return fromGroup ?? relId(player?.branch)
}

/**
 * Правило целиком: догружает группу, если она пришла числом (depth: 0), и считает
 * филиал ребёнка.
 *
 * @returns группа (если нашлась) и филиал ребёнка по правилу.
 */
export const resolvePlayerBranch = async (
  payload: Payload,
  player: { group?: unknown; branch?: unknown } | null | undefined,
): Promise<{ group: Group | null; branchId: number | null }> => {
  const groupId = relId(player?.group)
  const group =
    groupId != null
      ? await readByIdOrNull<Group>(
          payload,
          { collection: 'groups', id: groupId },
          {
            context: { groupId },
            errorText: '[branch] группа ребёнка не прочиталась — филиал взят собственный',
          },
        )
      : null
  return { group, branchId: playerBranchId({ group: group ?? undefined, branch: player?.branch }) }
}
