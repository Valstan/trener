import type { CollectionAfterChangeHook } from 'payload'

import { groupCoaches } from '../lib/coaches'
import { buildMatchCommentMessage } from '../lib/push/message'
import { pushToUsers } from '../lib/push/fanout'
import { groupChildren } from '../lib/groupChildren'
import { relId } from '../lib/relId'

// Фан-аут комментария к матчу (доводка 09.08): комментарии создавались молча —
// участники узнавали о них, только открыв матч.
//
// Адресаты — границы группы (те же, что у комментария на чтение): тренеры группы,
// родители её детей и аккаунты самих детей (комментарии к матчу читают все роли).
// Push-only. R4: текст комментария и имя автора наружу не уходят.
export const fanOutMatchComment: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  if (operation !== 'create') return doc

  const { payload } = req
  const groupId = relId((doc as { group?: unknown }).group)
  if (groupId == null) return doc
  const authorId = relId((doc as { author?: unknown }).author)

  try {
    const [coaches, children] = await Promise.all([
      groupCoaches(payload, groupId),
      groupChildren(payload, [groupId], { limit: 1000 }),
    ])

    const recipients = new Set<number>()
    for (const coachId of coaches) {
      recipients.add(coachId)
    }
    for (const c of children) {
      if (c.parentId != null) recipients.add(c.parentId)
      if (c.accountId != null) recipients.add(c.accountId)
    }
    if (authorId != null) recipients.delete(Number(authorId))
    if (!recipients.size) return doc

    const message = buildMatchCommentMessage()
    await pushToUsers(payload, recipients, message, {
      context: { commentId: (doc as { id?: unknown }).id },
      errorText: '[match-comment] пуш не отправлен',
    })
  } catch (err) {
    payload.logger.error({ err, commentId: (doc as { id?: unknown }).id }, '[match-comment] фан-аут упал')
  }

  return doc
}
