import type { CollectionBeforeDeleteHook } from 'payload'

import { deleteRelationsStrict } from './cleanupRelations'

// Штатного удаления в UI/API нет. Хук нужен только для полного удаления субъекта
// данных владельцем БД: required FK не должен оставить полутранзакцию (G135).
// Режим — строгий: неполная чистка означает висящие сообщения нити (как было
// до вынесения правила в канон — hooks/cleanupRelations.ts).
export const cleanupPaymentThread: CollectionBeforeDeleteHook = async ({ id, req: { payload } }) => {
  await deleteRelationsStrict(payload, id, [{ collection: 'payment-messages', field: 'thread' }])
}
