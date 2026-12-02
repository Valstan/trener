import type { Payload } from 'payload'

// Версия документа согласия / политики обработки ПДн (152-ФЗ, паттерн G7 `_v`).
// Единый источник правды: на эту версию ссылается запись Consents.policyVersion и
// статическая страница политики (PR3). Менять при изменении текста согласия/политики.
export const CONSENT_POLICY_VERSION = '2026-07-11'

// КАНОН «сколько активных согласий у родителя» (ADR-0011: одно правило — одно место).
//
// Правило было написано в трёх местах:
//   • lib/consentGate.ts — «нужен ли родителю экран согласия» (считает согласия);
//   • lib/push/consent.ts — «можно ли слать пуш родителю» (считает согласия);
//   • app/(frontend)/account/page.tsx — «показывать ли раздел отзыва согласия».
//
// Копии разошлись по форме: гейт и пуш фильтровали по `consentGiven: true`, а
// экран аккаунта считал ВСЕ строки согласий родителя. Расхождение было латентным
// (поле `consentGiven` обязательно и валидируется как `true` — строки с другим
// значением в БД не бывает), но правило надо было искать в трёх местах, и новая
// копия легко могла унаследовать не ту форму.
//
// Теперь правило одно здесь, и читают его все три места.
export const countActiveConsents = async (
  payload: Payload,
  parentId: number | string,
): Promise<number> => {
  const res = await payload.count({
    collection: 'consents',
    where: { and: [{ parent: { equals: parentId } }, { consentGiven: { equals: true } }] },
    overrideAccess: true,
  })
  return res.totalDocs
}
