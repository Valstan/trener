import type { CollectionAfterChangeHook, Payload } from 'payload'

import { buildPaymentMessage } from '../lib/push/message'
import { sendPushToUser } from '../lib/push/send'
import { relId } from '../lib/relId'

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
const isDemoUser = async (payload: Payload, id: number | null): Promise<boolean> => {
  if (id == null) return false
  const user = await payload
    .findByID({ collection: 'users', id: Number(id), depth: 0, overrideAccess: true })
    .catch(() => null)
  return Boolean(user?.demo)
}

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
    const thread = await payload
      .findByID({ collection: 'payment-threads', id: threadId, depth: 0, overrideAccess: true })
      .catch(() => null)
    if (!thread) return doc

    const parentId = relId(thread.parent)
    // Демо-признак нити (её родителя) и её автора. Обычно это один и тот же
    // человек — реплику родителя пишет он сам, — поэтому лишнего запроса нет.
    const parentDemo = await isDemoUser(payload, parentId)
    const authorDemo =
      authorId != null && authorId !== parentId ? await isDemoUser(payload, authorId) : parentDemo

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
        // Сверяем здесь, а не в where: null в users.demo (поле с defaultValue
        // false, но вдруг) считаем живым — ровно как isDemo() в access/roles.ts.
        if (Boolean(u.demo) !== authorDemo) continue
        recipients.add(u.id)
      }
    }
    if (authorId != null) recipients.delete(Number(authorId))
    if (!recipients.size) return doc

    const message = buildPaymentMessage(fromStaff ? 'toParent' : 'toStaff')
    for (const userId of recipients) {
      await sendPushToUser(payload, userId, message).catch((pushErr) => {
        payload.logger.error({ pushErr, userId }, '[payment-chat] пуш не отправлен')
      })
    }
  } catch (err) {
    payload.logger.error({ err, threadId }, '[payment-chat] фан-аут упал')
  }

  return doc
}
