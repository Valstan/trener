import type { CollectionBeforeDeleteHook } from 'payload'

import { deleteRelationsBestEffort } from './cleanupRelations'

// Удаление темы чата не должно оставлять осиротевшие сообщения (M9).
//
// ⚠️ Именно beforeDelete, как в cleanupSessionRelations: FK Payload на relationship —
// ON DELETE SET NULL, а chat_messages.topic_id NOT NULL (поле required). Удаление темы
// при живых сообщениях → БД пытается занулить topic_id → нарушает NOT NULL → весь
// DELETE откатывается. Поэтому чистим детей ПЕРЕД удалением родителя.
export const cleanupTopicRelations: CollectionBeforeDeleteHook = async ({ id, req: { payload } }) => {
  await deleteRelationsBestEffort(
    payload,
    id,
    [
      { collection: 'chat-messages', field: 'topic' },
      { collection: 'chat-reads', field: 'topic' },
    ],
    {
      context: { topicId: id },
      errorText: '[cleanup] не удалось очистить связи удалённой темы',
    },
  )
}
