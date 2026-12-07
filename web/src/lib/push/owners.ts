import type { Payload } from 'payload'

import { readByIdOrNull } from '../dbRead'
import { relId } from '../relId'

// КАНОН «кому шлём пуш о событии, касающемся всей сети» (ADR-0011: одно правило —
// одно место).
//
// Правило демо-изоляции адресатов: ДЕМО-событие → только демо-персонал,
// ЖИВОЕ событие → только живой персонал.
//
// Почему отбирать надо у ИСТОЧНИКА, а не у адресата: набор владельцев сети
// ГЛОБАЛЬНЫЙ (`roles:['owner']`, без фильтра по филиалу и без фильтра по демо),
// поэтому в нём есть и живой владелец, и демо-владелец. `sendPushToUser`
// отсекает только АДРЕСАТА-демо (у него `users.demo`), а ЖИВОЙ владелец проходит
// как ни в чём не бывало — и получал пуш о событии витрины.
//
// Демо-визитёр публичной витрины (/demo → роль «родитель») дожигался этого так:
// демо-родитель — обычный пользователь с `demo: true` и записанным согласием
// (его заводит ночной демо-сид, lib/demo/seedDemo.ts). На экране «Аккаунт» ему
// показывается кнопка «Отозвать согласие» (app/(frontend)/account/page.tsx), и
// отзыв уходил пушем ЖИВОМУ владельцу: «родитель отозвал согласие» — ложная
// тревога по 152-ФЗ от публичного гостя.
//
// То же правило уже было применено в двух местах (fanOutPaymentMessage,
// fanOutRegistration) — но написано там СВОИМИ словами, а в двух маршрутах
// (/account/consent-withdraw, /onboarding/role/select) его не было вовсе.
//
// null в users.demo (поле boolean DEFAULT false, но вдруг) считаем живым —
// ровно как isDemo() в access/roles.ts.

/**
 * Совпадает ли «природа» адресата с природой источника события.
 *
 * @param userDemo  признак демо у адресата (users.demo)
 * @param sourceDemo признак демо у источника события
 */
export const sameNature = (
  userDemo: boolean | null | undefined,
  sourceDemo: boolean,
): boolean => Boolean(userDemo) === sourceDemo

/**
 * Владельцы сети — адресаты пуша о событии, которое касается всей сети
 * (заявка на вход, отзыв согласия).
 *
 * Демо-изоляция применяется ЗДЕСЬ, у источника: демо-событие уходит только
 * демо-владельцам, живое — только живым. Служебное чтение — overrideAccess (G90).
 */
export const networkOwners = async (
  payload: Payload,
  sourceDemo: boolean,
): Promise<number[]> => {
  const owners = await payload.find({
    collection: 'users',
    where: { roles: { in: ['owner'] } },
    depth: 0,
    limit: 20,
    pagination: false,
    overrideAccess: true,
  })
  return owners.docs.filter((o) => sameNature(o.demo, sourceDemo)).map((o) => o.id)
}

/**
 * Канон «природа пользователя по его id» — прочитать демо-признак пользователя.
 *
 * Правило было написано в ДВУХ местах — своими словами:
 *   • hooks/fanOutPaymentMessage.ts — «демо ли автор реплики платёжного диалога»;
 *   • hooks/fanOutRegistration.ts — «демо ли заявитель заявки ребёнка».
 *
 * Обе копии читали пользователя одинаково (findByID по users, depth: 0,
 * overrideAccess, ошибка → «не демо») — но правило надо было искать в двух
 * файлах, и новая копия (третий фан-аут) легко могла унаследовать не тот
 * откат. Теперь правило одно здесь.
 *
 * Разбор id — по канону (lib/relId.ts, `relId`): раньше здесь стояло
 * `id: Number(id)`, и нечисловая строка давала `NaN` — запрос в базу уходил с
 * NaN, чтение падало, и пользователь считался «не демо» (причина уходила в
 * журнал, то есть деградация была видна, но не «молча»). Теперь пусто или
 * нечисловой id — это штатное «пользователя нет» (`relId` → null), без запроса
 * в базу и без ложной ошибки в журнале.
 *
 * Откат при сбое чтения СОХРАНЁН из обеих копий: пользователя не нашли →
 * считаем живым (демо=false). Иначе сбой чтения погасил бы демо-событие
 * наоборот — уведомление ушло бы живому адресату.
 *
 * Но «сбой базы» и «пользователя нет» — разные вещи: сбой теперь попадает в журнал
 * (канон lib/dbRead.ts), а штатное «пользователя нет» остаётся молчанием. Раньше
 * `.catch(() => null)` делал оба случая одинаковыми.
 *
 * @param id id пользователя; null/undefined/нечисловая строка → «не демо»
 *           («пользователя нет»).
 */
export const demoFlagOfUser = async (
  payload: Payload,
  id: number | string | null | undefined,
): Promise<boolean> => {
  // Разбор id — по канону (lib/relId.ts): пусто или нечисловой id → null.
  const userId = relId(id)
  if (userId == null) return false
  const user = await readByIdOrNull<{ id: number; demo?: boolean | null }>(
    payload,
    { collection: 'users', id: userId },
    {
      context: { userId },
      errorText: '[push] пользователь не прочитан — демо-признак принят за «живой»',
    },
  )
  return Boolean(user?.demo)
}
