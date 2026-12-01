import type { CollectionBeforeDeleteHook } from 'payload'

import { deleteRelationsBestEffort } from './cleanupRelations'

// Каскад при удалении ВОПРОСА (головы нитки чата M4). FK-грабля как у
// cleanupSessionRelations: question-messages.question — required (NOT NULL) ⨯
// ON DELETE SET NULL → DELETE головы блокируется. Чистим реплики перед удалением.
// Работает и при каскаде от удаления родителя: cleanupUserRelations удаляет
// questions через payload.delete → этот хук срабатывает на каждый вопрос.
export const cleanupQuestionRelations: CollectionBeforeDeleteHook = async ({
  id,
  req: { payload },
}) => {
  await deleteRelationsBestEffort(
    payload,
    id,
    [{ collection: 'question-messages', field: 'question' }],
    {
      context: { questionId: id },
      errorText: '[cleanup] не удалось очистить реплики удаляемого вопроса',
    },
  )
}
