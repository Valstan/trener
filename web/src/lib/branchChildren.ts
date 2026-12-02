import type { Payload, Where } from 'payload'

// КАНОН «дети филиала» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО: дети, за которых отвечает персонал филиала, — это
//   • дети ГРУПП филиала (players.group ∈ групп филиала), плюс
//   • дети БЕЗ ГРУППЫ, у которых проставлен собственный филиал
//     (players.branch = филиал, players.group пуст).
//
// Правило было написано в ПЯТИ местах — каждое по-своему:
//   • collections/Players.ts (админ филиала) — «группы филиала ИЛИ безгрупповые
//     дети филиала» (форма с `group: { exists: false }`);
//   • collections/Players.ts (тренер) — то же, но филиалыplural: безгрупповые
//     дети филиалов ЕГО групп;
//   • collections/Subscriptions.ts (readSubscriptions) — ТОЛЬКО дети групп
//     филиала: безгрупповые дети в скоуп админа не попадали;
//   • collections/Subscriptions.ts (createSubscriptions) — дети групп филиала
//     ИЛИ «запись по филиалу»;
//   • app/(frontend)/coach/payment/route.ts — дети групп филиала ИЛИ дети с
//     players.branch = филиал (без проверки «без группы»);
//   • app/(frontend)/coach/payments/page.tsx — то же для ВЫБРАННОГО владельцем
//     филиала (контекст филиала из cookie).
//
// Расхождения стоили реальной потери: администратор филиала ЗАПИСЫВАЛ оплату
// безгрупповому ребёнку своего филиала (маршрут это разрешает, хук
// stampSubscription это подтверждает), а увидеть запись не мог — read-скоуп
// абонементов был УЖЕ, чем скоуп записи. На экране «Оплата» такой ребёнок
// показывался как «оплата не отмечена», а его платёж не попадал в «Собрано за
// месяц». Запись есть, денег в итоге нет — и нигде это не выглядит как ошибка.
//
// Правило читает `players.group`/`players.branch` — те же поля, что и канон
// «филиал ребёнка» (lib/playerBranch.ts): филиал ребёнка — это филиал ЕГО
// группы, а если группы нет — собственный филиал ребёнка. Поэтому «безгрупповой
// ребёнок филиала» — это ровно «ребёнок, чей филиал по канону равен филиалу
// админа, но группы у него ещё нет».
//
// Формы ответа — две, и это не две реализации правила:
//   • Where — когда скоуп применяется к коллекции `players` (access и маршруты);
//   • плоский список id — когда скоуп применяется к ДРУГОЙ коллекции
//     (абонементы привязаны к ребёнку, а не к группе: вложенный
//     relationship-where по `player.group` заставил бы Payload джойнить
//     коллекции и применять их async-access — риск рекурсии и протечки,
//     критик M2 H2).

/**
 * Where по детям филиала(ов) — для скоупа коллекции `players`.
 *
 * @param branchIds филиалы, чьи безгрупповые дети в скоупе (у админа — один,
 *                  у тренера — филиалы его групп, у владельца с контекстом —
 *                  выбранный филиал)
 * @param groupIds группы, чьи дети в скоупе
 */
export const branchChildrenWhere = (
  branchIds: readonly (string | number)[],
  groupIds: readonly (string | number)[],
): Where => ({
  or: [
    // Пустой список групп — не «ничего не найти», а «детей этих групп нет»:
    // безгрупповые дети филиала остаются в скоупе (см. вторую ветку).
    ...(groupIds.length ? [{ group: { in: [...groupIds] } }] : []),
    { and: [{ branch: { in: [...branchIds] } }, { group: { exists: false } }] },
  ],
})

/**
 * id детей филиала(ов) — плоский список (G90-safe: без вложенных
 * relationship-where).
 *
 * Один запрос: тот же Where, что и у `branchChildrenWhere`.
 */
export const branchChildrenIds = async (
  payload: Payload,
  branchIds: readonly (string | number)[],
  groupIds: readonly (string | number)[],
): Promise<number[]> => {
  const children = await payload.find({
    collection: 'players',
    where: branchChildrenWhere(branchIds, groupIds),
    depth: 0,
    limit: 10000,
    pagination: false,
    overrideAccess: true,
  })
  return children.docs.map((doc) => doc.id)
}
