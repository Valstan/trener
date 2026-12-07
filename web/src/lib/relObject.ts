// КАНОН «заполненная связь или null» (ADR-0011: одно правило — одно место).
//
// Парный к `relId` (lib/relId.ts): `relId` достаёт ЧИСЛОВОЙ ID из значения связи,
// `relObject` достаёт САМУ ЗАПОЛНЕННУЮ СВЯЗЬ — документ, пришедший вместо id.
//
// ПРАВИЛО: значение связи в Payload — это либо id (число/строка) при depth: 0,
// либо ЗАПОЛНЕННЫЙ ДОКУМЕНТ (объект) при depth ≥ 1. «Заполненная связь» — только
// второй случай; всё остальное — null. Связь «к одному» (hasOne): массива там не
// бывает, поэтому массив — тоже не заполненная связь.
//
// Правило было написано в СЕМИ местах — своими словами, и формы разошлись:
//   • lib/auth/invite.ts — `typeof tok.player === 'object' && tok.player !== null`;
//   • lib/auth/invite.ts — `typeof group === 'object' && group !== null`;
//   • lib/playerBranch.ts — `typeof group === 'object' && group !== null`;
//   • app/(frontend)/coach/payment-chats/[id]/page.tsx — `x && typeof x === 'object'`;
//   • app/(frontend)/coach/payment-chats/page.tsx — `typeof x === 'object' ? x.name : …`;
//   • app/(frontend)/coach/requests/page.tsx — `typeof proposed === 'object' && …`;
//   • app/(frontend)/account/page.tsx — `typeof child.account === 'object' && child.account`.
//
// Расхождение, из-за которого копии и существовали: `typeof null === 'object'` —
// ПРАВДА. Форма «`typeof x === 'object' ? x.name : запасной`» на ПУСТОЙ связи
// (`x === null`) выбирает ветку «заполнено» и падает на `null.name` — TypeError на
// весь экран. Формы с `&& x !== null` от этого защищены, но их приходилось писать и
// проверять вручную в каждой копии, а правило «связь заполнена или нет» надо было
// искать в семи файлах.
//
// Теперь правило одно здесь. Гейт против возврата копии —
// lib/relObject.gates.test.ts.
//
// ПОВЕДЕНИЕ: разборы, которые читались через канон, дают тот же результат.
// Отличие одно и оно в пользу канона: МАССИВ больше не считается заполненной
// связью (связь «к одному» массивом не бывает, а «массив — документ» читать
// бессмысленно).

/**
 * Заполненная связь — объект документа — или null.
 *
 * @param v значение связи Payload (id при depth: 0, документ при depth ≥ 1)
 * @returns объект связи или null (связи нет / пришёл id / пришло неожиданное)
 */
export const relObject = <T extends object>(v: unknown): T | null => {
  if (v == null) return null
  if (typeof v !== 'object') return null
  if (Array.isArray(v)) return null
  return v as T
}
