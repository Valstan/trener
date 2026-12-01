import type { CollectionBeforeDeleteHook } from 'payload'

import { deleteRelationsStrict } from './cleanupRelations'

// Режим — строгий: удаление матча обязано убрать комментарии, иначе остаётся
// висящая запись, ссылающаяся на удалённый матч. Ошибка удаления ПРОБРАСЫВАЕТСЯ
// (как было до вынесения правила в канон — hooks/cleanupRelations.ts).
export const cleanupMatchRelations: CollectionBeforeDeleteHook = async ({ id, req: { payload } }) => {
  await deleteRelationsStrict(payload, id, [{ collection: 'match-comments', field: 'match' }])
}
