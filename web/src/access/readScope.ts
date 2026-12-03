import type { Where } from 'payload'

import {
  adminBranchId,
  branchGroupIds,
  branchSessionIds,
  childGroupIds,
  coachGroupIds,
  coachSessionIds,
  isChild,
  isCoach,
  isFullOwner,
  isParent,
  parentGroupIds,
  type PayloadLike,
} from './roles'

// КАНОН «скоуп чтения коллекции» (ADR-0011: одно правило — одно место).
//
// Правило «кто какие записи коллекции читает» было написано в ШЕСТИ коллекциях
// каждое в своём файле — и копии разошлись по форме:
//
//   • collections/Notifications.ts, collections/Rsvps.ts — «по тренировке»:
//     персонал → { session: { in: <свои сессии> } }, родитель → свои записи;
//   • collections/Questions.ts, collections/QuestionMessages.ts — «по группе»:
//     персонал → { group: { in: <свои группы> } }, родитель → свои записи;
//   • collections/Matches.ts, collections/TrainingSessions.ts — «по группе», но
//     родителю видны не его записи (у матча/тренировки нет поля parent), а записи
//     ГРУПП его детей.
//
// Правило одно, а копий шесть: правило надо было искать в шести файлах, и новая
// копия (седьмая коллекция) легко могла унаследовать не тот порядок проверок или
// не тот «пустой скоуп». Порядок здесь — часть поведения:
//
//   1. нет пользователя → ничего;
//   2. ЖИВОЙ владелец сети → всё;
//   3. админ филиала (и демо-владелец/демо-админ — своим демо-филиалом) → записи
//      групп/сессий СВОЕГО филиала;
//   4. тренер → записи своих групп/сессий;
//   5. родитель → либо свои записи (поле parent), либо записи групп своих детей;
//   6. ребёнок → записи своей группы (матчи; см. childScope).
//
// ВАЖНО: админ проверяется ПЕРЕД тренером, а демо-владелец/демо-админ попадает в
// ветку админа (adminBranchId) — иначе демо-тур получил бы доступ ко всей сети
// (D-029/#166). Этот порядок сохранён из копий один в один.
//
// Коллекции с ДРУГОЙ осью (Players — дети без группы, Groups — по своей группе,
// Announcements — сетевые/филиальные объявления, Subscriptions — по ребёнку) сюда
// НЕ сводятся: у них своя семантика, и подгонять её под этот канон — значит
// изменить поведение. Их правила живут в своих файлах (см. docs/project-lens.md
// §4.2) и сюда не входят.
//
// ПРО «персональные записи» (ownRecordsScope ниже) — другой канон того же
// семейства: там нет оси персонала, только «владелец / родитель / никто».

/** Поле связи, по которому выборка ограничивается персоналом. */
type ReadScopeRelation = 'group' | 'session'

/** Что видит родитель: свои записи (поле parent) или записи групп своих детей. */
type ReadScopeParent = 'own' | 'childGroups'

export type CollectionReadScopeOptions = {
  /** Поле связи, по которому ограничивается выборка персоналом. */
  relation: ReadScopeRelation
  /** Ось родителя: свои записи или группы своих детей. */
  parentScope: ReadScopeParent
  /** Видит ли ребёнок записи своей группы (матчи). */
  childScope?: boolean
}

/** Минимальный контракт пользователя для правила (та же форма, что в roles.ts). */
export type ReadScopeUser = {
  id: string | number
  roles?: string[] | null
  branch?: { id: string | number } | string | number | null
  demo?: boolean | null
}

const byRelation = (relation: ReadScopeRelation, ids: (string | number)[]): Where =>
  relation === 'session' ? { session: { in: ids } } : { group: { in: ids } }

/**
 * Скоуп чтения коллекции — одно правило для всех потребителей.
 *
 * @returns `true` — все записи; `Where` — ограничение выборки; `false` — ничего.
 */
export const collectionReadScope = async (
  req: PayloadLike,
  user: ReadScopeUser | null | undefined,
  { relation, parentScope, childScope = false }: CollectionReadScopeOptions,
): Promise<true | Where | false> => {
  if (!user) return false
  if (isFullOwner(user)) return true

  // Админ филиала — записи групп/сессий своего филиала (M5). Ветка ПЕРЕД тренером:
  // у пользователя с обеими ролями побеждает филиал (так было в копиях).
  const branch = adminBranchId(user)
  if (branch != null) {
    const ids =
      relation === 'session' ? await branchSessionIds(req, branch) : await branchGroupIds(req, branch)
    if (!ids.length) return false
    return byRelation(relation, ids)
  }

  if (isCoach(user)) {
    const ids =
      relation === 'session' ? await coachSessionIds(req, user.id) : await coachGroupIds(req, user.id)
    if (!ids.length) return false
    return byRelation(relation, ids)
  }

  if (isParent(user)) {
    // «Свои записи» — запись сама помечена адресатом (notifications.parent,
    // rsvps.parent, questions.parent, question-messages.parent).
    if (parentScope === 'own') return { parent: { equals: user.id } }
    // «Группы своих детей» — у записи нет поля parent (матч, тренировка): видно
    // то, что относится к группам, где у родителя есть ребёнок.
    const ids = await parentGroupIds(req, user.id)
    if (!ids.length) return false
    return { group: { in: ids } }
  }

  if (childScope && isChild(user)) {
    const ids = await childGroupIds(req, user.id)
    return ids.length ? { group: { in: ids } } : false
  }

  return false
}

// КАНОН «скоуп чтения персональных записей» (ADR-0011: одно правило — одно место).
//
// Правило: владелец сети видит всё; РОДИТЕЛЬ видит СВОИ записи (по полю связи,
// где запись адресована родителю); ВСЕ ОСТАЛЬНЫЕ — ничего.
//
// Правило было написано в ТРЁХ коллекциях — каждое в своём файле, своими словами:
//
//   • collections/Consents.ts           — согласия 152-ФЗ, поле `parent`;
//   • collections/ChildRegistrations.ts — заявки ребёнка, поле `proposedParent`;
//   • collections/LegalSignatures.ts    — журнал подписей, поле `signer`.
//
// Копии разошлись по ГЛАВНОМУ — по терминалу:
//
//   • ChildRegistrations и LegalSignatures — fail-closed: «роль не подошла →
//     false»;
//   • Consents — БЕЗ терминала: владельцу отдавалось `true`, а ВСЕМ остальным
//     (тренер, ребёнок, заявитель, админ филиала) — Where «consents.parent =
//     мой id». То есть коллекция 152-ФЗ отдавала не-родителю фильтр вместо
//     запрета.
//
// Почему это дефект, а не «мелочь»:
//
//   • доктрина проекта — «все read-гейты терминалят на «роль не подошла →
//     false»» (access/chatScope.ts, где ТОТ ЖЕ дефект закрыли для заявителя;
//     access/readScope.test.ts — отдельный тест на терминал);
//   • поле consents.parent по смыслу — «родитель, давший согласие». Согласие
//     может быть адресовано тренеру или ребёнку только ошибкой персонала
//     (createConsent для owner/admin роль цели НЕ проверяет), и тогда этот
//     не-родитель читал запись согласия — вместе со списком детей (ПДн).
//   • fail-open здесь — тихий: список «своих» выглядит как честный ответ.
//
// Что НЕ меняется: владелец — всё; родитель — свои записи по своему полю.
// Единственное изменение — не-родитель получает `false` вместо пустого Where.
// Для честного не-родителя результат тот же (пусто), потому что его id в
// consents.parent не стоит.
//
// Коллекции с ОСЬЮ ПЕРСОНАЛА (PaymentThreads — админ филиала видит нити своего
// филиала; Players — админ/тренер/ребёнок) сюда НЕ сводятся: у них правило
// другое, и подгонка изменила бы поведение. Их правила живут в своих файлах.

/**
 * Скоуп чтения персональных записей — одно правило для всех потребителей.
 *
 * @param user пользователь (JWT-claim)
 * @param parentField поле связи, по которому родителю видны его записи
 * @returns `true` — все записи; `Where` — свои записи; `false` — ничего.
 */
export const ownRecordsScope = (
  user: ReadScopeUser | null | undefined,
  parentField: string,
): true | Where | false => {
  if (!user) return false
  if (isFullOwner(user)) return true
  if (isParent(user)) return { [parentField]: { equals: user.id } }
  return false
}
