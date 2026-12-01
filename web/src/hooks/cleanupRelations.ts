import type { CollectionSlug, Payload } from 'payload'

// КАНОН «удалить связанные записи по полю связи» (ADR-0011: одна реализация правила,
// читают все).
//
// Правило было продублировано в СЕМИ хуках очистки (cleanupSessionRelations,
// cleanupTopicRelations, cleanupUserRelations, cleanupPlayerRelations,
// cleanupQuestionRelations, cleanupMatchRelations, cleanupPaymentThread): каждый
// писал свой цикл «payload.delete({ collection, where: { <field>: { equals: id } } })»
// и свой обработчик ошибки.
//
// Копии разошлись в ГЛАВНОМ — в том, что делать с ошибкой удаления:
//   • cleanupSessionRelations, cleanupTopicRelations, cleanupUserRelations,
//     cleanupPlayerRelations, cleanupQuestionRelations — глотали ошибку: логировали
//     и шли дальше (удалить сессию без её уведомлений лучше, чем не удалить вовсе);
//   • cleanupMatchRelations и cleanupPaymentThread — ПРОБРАСЫВАЛИ её: удаление
//     матча без комментариев обязано упасть, иначе остаётся висящая запись.
//
// Разница в режиме была не высказана нигде — она читалась только по коду каждого
// хука, и новая копия правила легко могла унаследовать не тот режим. Теперь режим
// выбирается ЯВНО вызовом (best-effort / строгий), а само правило — одно.
//
// Что НЕ меняется: набор коллекций и полей, overrideAccess, тексты ошибок в лог,
// контекст лога и порядок обхода — всё как было в каждом хуке.

/** Коллекция и поле связи, по которому чистим записи удаляемой сущности. */
export type RelationTarget = { collection: CollectionSlug; field: string }

/**
 * Удалить записи, ссылающиеся на удаляемую сущность. Ошибка удаления — в лог,
 * работа продолжается (best-effort).
 *
 * @param context контекст лога (id сущности и т.п.) — у каждого места свой
 * @param errorText текст ошибки в лог — у каждого места свой (в нём — смысл места)
 */
export const deleteRelationsBestEffort = async (
  payload: Payload,
  id: number | string,
  targets: readonly RelationTarget[],
  { context, errorText }: { context: Record<string, unknown>; errorText: string },
): Promise<void> => {
  for (const { collection, field } of targets) {
    try {
      await payload.delete({
        collection,
        where: { [field]: { equals: id } },
        overrideAccess: true,
      })
    } catch (err) {
      payload.logger.error({ err, ...context, collection }, errorText)
    }
  }
}

/**
 * То же, но ошибка удаления пробрасывается: удаление обязано быть полным
 * (иначе остаются висящие записи, ссылающиеся на удалённую сущность).
 */
export const deleteRelationsStrict = async (
  payload: Payload,
  id: number | string,
  targets: readonly RelationTarget[],
): Promise<void> => {
  for (const { collection, field } of targets) {
    await payload.delete({
      collection,
      where: { [field]: { equals: id } },
      overrideAccess: true,
    })
  }
}
