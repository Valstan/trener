import type { Payload, Where } from 'payload'

import type { Player } from '../payload-types'

// КАНОН «чьи это дети» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО. Ось «родитель/ребёнок по отношениям» — это ДВА правила об одном поле
// `players`:
//
//   • дети РОДИТЕЛЯ — строки, у которых `players.parent` = этот родитель;
//   • своя запись РЕБЁНКА — строка, у которой `players.account` = этот аккаунт
//     (у ребёнка он один: поле `unique`).
//
// Правило было написано в ШЕСТНАДИЦАТИ местах — каждое по-своему:
//
//   • access/roles.ts (parentGroupIds) — дети родителя → их группы;
//   • access/roles.ts (childGroupIds) — своя запись ребёнка → его группа;
//   • collections/Players.ts — скоуп чтения: родитель — свои дети,
//     ребёнок — своя запись;
//   • collections/Subscriptions.ts — абонементы СВОИХ детей (плоский список id);
//   • lib/paymentBranch.ts — филиалы родителя по его детям;
//   • lib/consentGate.ts — «есть ли у родителя дети» (счётчик);
//   • app/(frontend)/parent/page.tsx — «есть ли у родителя дети» (счётчик);
//   • app/(frontend)/parent/schedule/page.tsx — дети родителя для RSVP;
//   • app/(frontend)/parent/ask/page.tsx — группы родителя для вопроса;
//   • app/(frontend)/parent/payments/page.tsx — свои дети (через access-скоуп);
//   • app/(frontend)/account/page.tsx — свои дети (через access-скоуп);
//   • app/(frontend)/auth/consent/route.ts — дети родителя для согласия 152-ФЗ;
//   • app/(frontend)/onboarding/consent/page.tsx — дети родителя для согласия;
//   • app/(frontend)/coach/payment-chats/[id]/page.tsx — дети родителя диалога;
//   • app/(frontend)/account/child-request/respond/route.ts — дети родителя для
//     сверки заявки (склейка с существующим ребёнком);
//   • app/(frontend)/account/child-account/route.ts — «это МОЙ ребёнок» (проверка
//     владения по id);
//   • app/(frontend)/parent/question/route.ts — «у меня есть ребёнок в этой группе»;
//   • scripts/export-data-subject.ts — выгрузка данных субъекта (152-ФЗ).
//
// Копии расходились по форме (Where против плоского списка id против СЧЁТЧИКА), по
// ЛИМИТУ (1 / 100 / 200 / 1000 / без лимита) и по флагу `pagination` (четыре копии
// оставили его по умолчанию — лишний COUNT-запрос на каждом вызове). Правило надо было
// искать в шестнадцати местах, а новая копия легко могла унаследовать не тот лимит —
// и «мои дети» превратился бы в «мои дети, но только первые 100».
//
// ТЕПЕРЬ правило одно здесь, а читают его все шестнадцать.
//
// ЧТО НЕ МЕНЯЕТСЯ. Лимит и глубина чтения — ПАРАМЕТРЫ ВЫЗЫВАЮЩЕГО (как в каноне
// «дети групп», lib/groupChildren.ts): у каждого места своя задача и свой предел
// (у «мои дети» для согласия — сотня, у групп родителя — тысяча). Канон не навязывает
// единый лимит: это изменило бы поведение. Но теперь предел ВИДЕН в одном месте и
// у каждого вызова — рядом с вызовом.
//
// Гейт на возврат копии правила — lib/ownChildren.gates.test.ts.

/**
 * Where: дети родителя — для скоупа коллекции `players`.
 *
 * `null` — это не «никто», а «родителя нет»: `equals: null` в Payload означает
 * «связь пуста». Такая форма нужна там, где id родителя приходит из связи диалога
 * (`payment-threads.parent`) и может оказаться пустым.
 */
export const ownChildrenWhere = (parentId: string | number | null): Where => ({
  parent: { equals: parentId },
})

/**
 * Where: своя запись ребёнка — по его собственному аккаунту.
 *
 * Отдельная форма от `ownChildrenWhere`: поле другое (`account`, а не `parent`), и
 * перепутать их — значит отдать ребёнку чужих детей, а родителю — чужого ребёнка.
 */
export const childAccountWhere = (childId: string | number): Where => ({
  account: { equals: childId },
})

/**
 * Дети родителя — строки коллекции `players`.
 *
 * @param parentId аккаунт родителя (`players.parent`)
 * @param limit предел выборки — задаёт вызывающий
 * @param depth глубина раскрытия связей: 1 нужен там, где важно ПРИСОЕДИНЕНИЕ
 *        (например, филиал группы ребёнка)
 */
export const ownChildren = async (
  payload: Payload,
  parentId: string | number,
  { limit, depth = 0 }: { limit?: number; depth?: number } = {},
): Promise<Player[]> => {
  const res = await payload.find({
    collection: 'players',
    where: ownChildrenWhere(parentId),
    depth,
    limit,
    // Служебное чтение (G90) и без пагинации: COUNT-запрос тут не нужен, а строки
    // те же, что и при `pagination: true` (Payload режет выборку по limit в обоих
    // случаях — разница только в метаданных).
    pagination: false,
    overrideAccess: true,
  })
  return res.docs as Player[]
}

/**
 * Сколько у родителя детей — счётчиком (без выборки строк).
 *
 * Отдельная форма потому, что «есть ли вообще дети» — вопрос про СЧЁТ, а не про
 * строки: два места (экран родителя и гейт согласия 152-ФЗ) спрашивают именно это,
 * и раньше условие было написано в них своих копией.
 */
export const countOwnChildren = async (
  payload: Payload,
  parentId: string | number,
): Promise<number> => {
  const res = await payload.count({
    collection: 'players',
    where: ownChildrenWhere(parentId),
    overrideAccess: true,
  })
  return res.totalDocs
}

/**
 * Своя запись ребёнка (по его аккаунту) — одна.
 *
 * Поле `players.account` — unique, поэтому строка максимум одна.
 */
export const childOwnRecord = async (
  payload: Payload,
  childId: string | number,
  { depth = 0 }: { depth?: number } = {},
): Promise<Player | null> => {
  const res = await payload.find({
    collection: 'players',
    where: childAccountWhere(childId),
    depth,
    limit: 1,
    pagination: false,
    overrideAccess: true,
  })
  return (res.docs[0] as Player | undefined) ?? null
}
