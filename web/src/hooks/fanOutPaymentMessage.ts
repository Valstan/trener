import type { CollectionAfterChangeHook } from 'payload'

import { buildPaymentMessage } from '../lib/push/message'
import { pushToUsers } from '../lib/push/fanout'
import { demoFlagOfUser, sameNature } from '../lib/push/owners'
import { readByIdOrNull } from '../lib/dbRead'
import { relId, sameId } from '../lib/relId'

// Фан-аут сообщения в платёжном диалоге (доводка 09.08): раньше нить не уведомляла
// НИКОГО — родитель писал в бухгалтерию и ждал, пока туда заглянут; ответ бухгалтера
// родитель тоже не видел до следующего захода.
//
// Адресат — ВТОРАЯ сторона: реплика родителя → владелец и админ филиала нити;
// реплика бухгалтерии → родитель. Push-only, без ack. R4: ни суммы, ни текста в
// payload — только зов открыть раздел.

// Демо-изоляция (D-029/#166): демо-реплика не уведомляет НИКОГО живого. Получатели
// здесь — не члены группы (их sendPushToUser отсеял бы по target.demo), а
// ГЛОБАЛЬНО `roles:['owner']` без фильтра филиала/демо → в наборе есть живой
// владелец, и sendPushToUser его не режет (проверяет только адресата).
//
// Раньше глушитель смотрел ТОЛЬКО на doc.demoGuest — его ставит хук demoGuestLimit
// для витринного гостя (посетителя демо-тура). Но ночной демо-сид
// (lib/demo/seedDemo.ts) пишет платёжные сообщения через Local API без user →
// demoGuest=false, и демо-реплика родителя уходила пушем ЖИВОМУ владельцу
// («Вопрос по оплате»). Поле не годилось как признак «это демо».
//
// Правило вместо этого: демо ↔ демо, живой ↔ живой. Признак берём у ИСТОЧНИКА
// (автор реплики), а у получателей сверяем с ним — то же правило, что в
// fanOutRegistration (там получатели отбираются по `demo` источника).
//
// Признак пользователя по id читается общим каноном (lib/push/owners.ts,
// demoFlagOfUser) — раньше здесь стояла своя копия этого чтения.
export const fanOutPaymentMessage: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  if (operation !== 'create') return doc

  // Реплика витринного гостя — фан-аута нет вовсе (демо-изоляция, D-029/#166).
  if ((doc as { demoGuest?: boolean }).demoGuest) return doc

  const { payload } = req
  const threadId = relId((doc as { thread?: unknown }).thread)
  if (threadId == null) return doc
  const fromStaff = (doc as { authorRole?: string }).authorRole === 'staff'
  const authorId = relId((doc as { author?: unknown }).author)

  try {
    // Сбой базы — НЕ «диалога нет»: причина в журнале (канон lib/dbRead.ts).
    // Раньше `.catch(() => null)` выглядел как «платёжного диалога нет» — весь
    // фан-аут пропускался молча, и по журналу было не видно, что адресат просто
    // не узнал.
    const thread = await readByIdOrNull<{ parent?: unknown; branch?: unknown }>(
      payload,
      { collection: 'payment-threads', id: threadId },
      {
        context: { threadId, messageId: (doc as { id?: number }).id },
        errorText: '[payment-chat] диалог не прочитан — фан-аут упущен',
      },
    )
    if (!thread) return doc

    const parentId = relId(thread.parent)
    // Демо-признак нити (её родителя) и её автора. Обычно это один и тот же
    // человек — реплику родителя пишет он сам, — поэтому лишнего запроса нет.
    const parentDemo = await demoFlagOfUser(payload, parentId)
    const authorDemo =
      // Сравнение id'ов — по канону (lib/relId.ts, sameId): своя форма того же правила.
      authorId != null && !sameId(authorId, parentId)
        ? await demoFlagOfUser(payload, authorId)
        : parentDemo

    const recipients = new Set<number>()
    if (fromStaff) {
      // Бухгалтерия → родитель. Демо-персонал не должен писать ЖИВОЙ нити:
      // иначе пуш уйдёт живому родителю (утечка витрины в живой чат).
      if (authorDemo !== parentDemo) return doc
      if (parentId != null) recipients.add(Number(parentId))
    } else {
      const branchId = relId(thread.branch)
      const staff = await payload.find({
        collection: 'users',
        where: {
          or: [
            { roles: { in: ['owner'] } },
            ...(branchId != null ? [{ and: [{ roles: { in: ['admin'] } }, { branch: { equals: branchId } }] }] : []),
          ],
        },
        depth: 0,
        limit: 100,
        pagination: false,
        overrideAccess: true,
      })
      for (const u of staff.docs) {
        // Демо-реплика → только демо-персонал; живая реплика → только живой.
        // Правило «природа адресата = природа источника» — в каноне
        // (lib/push/owners.ts); здесь оно применено к набору персонала нити.
        if (!sameNature(u.demo, authorDemo)) continue
        recipients.add(u.id)
      }
    }
    if (authorId != null) recipients.delete(Number(authorId))
    if (!recipients.size) return doc

    const message = buildPaymentMessage(fromStaff ? 'toParent' : 'toStaff')
    await pushToUsers(payload, recipients, message, {
      context: { threadId },
      errorText: '[payment-chat] пуш не отправлен',
    })
  } catch (err) {
    payload.logger.error({ err, threadId }, '[payment-chat] фан-аут упал')
  }

  return doc
}
