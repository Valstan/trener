import { authorLabel } from './authorName'

// КАНОН «переписка нитки» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО: переписка нитки «вопрос тренеру» — это ГОЛОВА (вопрос родителя) плюс
// РЕПЛИКИ, и подпись автора у всех одна и та же: имя КАК ЕСТЬ, а имени нет —
// надпись места (канон имён, lib/authorName.ts).
//
// Правило было написано в ДВУХ местах — по одному на каждый экран нитки:
//   • app/(frontend)/parent/ask/[id]/page.tsx — глазами родителя;
//   • app/(frontend)/coach/question/[id]/page.tsx — глазами тренера.
//
// Копии разошлись по форме:
//   • родитель: подпись по РОЛИ — `m.authorRole === 'coach'
//     ? (author?.name ?? 'Тренер') : (user.name ?? 'Вы')`;
//   • тренер: подпись по НАЛИЧИЮ имени — `author?.name ?? (m.authorRole === 'coach'
//     ? 'Тренер' : parentName)`.
//
// Расхождение было неочевидным. Подпись родителя в нитке берётся ЖИВЫМ именем
// (у нитки нет снимка authorName — в отличие от чата, комментария к матчу и
// платёжного диалога), а имя пользователя бывает пустым: у `users.name` нет ни
// обязательности, ни проверки. И тогда подпись автора становилась ПУСТОЙ —
// ровно то, что канон имён уже запретил («имя из одних пробелов — это „имени
// нет“», надписью становится надпись места). Плюс надпись места в двух копиях
// была разной, а форма правила — тем более.
//
// Теперь правило одно — здесь, и читают его оба экрана. Надписи мест — свои у
// каждого экрана (родитель подписывает себя «Вы», тренер видит родителя как
// «Родитель»), и они приходят аргументами.
//
// Гейт на возврат копии — lib/threadMessages.gates.test.ts.

/** Кто написал в нитке: родитель или тренер. */
type ThreadRole = 'parent' | 'coach'

/** Сообщение нитки — в том виде, в каком его рисует экран. */
export type ThreadMessage = {
  id: string
  authorRole: ThreadRole
  authorName: string
  body: string
  createdAt: string | null
}

/** Реплика нитки — в том виде, в каком её отдаёт база. */
export type ThreadReply = {
  id: number | string
  /** Автор реплики — связь на пользователя (объект при depth:1). */
  author?: unknown
  authorRole: ThreadRole
  body: string
  createdAt?: string | null
}

/**
 * Имя автора из связи `author`.
 *
 * Связь приходит объектом (depth:1) — или числом (depth:0), и тогда имени нет:
 * подписью станет надпись места.
 */
const relationName = (author: unknown): string | null => {
  if (!author || typeof author !== 'object') return null
  const name = (author as { name?: unknown }).name
  return typeof name === 'string' ? name : null
}

/**
 * Переписка нитки: голова (вопрос родителя) + реплики.
 *
 * Подпись автора — по канону имён (`lib/authorName.ts`, `authorLabel`): имя КАК
 * ЕСТЬ; имени нет (нет автора, имя пустое или из одних пробелов) — надпись
 * места.
 *
 * @param head тело головы нитки (вопрос родителя)
 * @param parentName имя родителя нитки — живое имя (у нитки нет снимка имени)
 * @param parentFallback надпись места, если у родителя нет имени
 * @param coachFallback надпись места, если у тренера нет имени
 * @param replies реплики нитки — как их отдаёт база
 */
export const threadMessages = ({
  head,
  parentName,
  parentFallback,
  coachFallback,
  replies,
}: {
  head: { body: string; createdAt?: string | null }
  parentName?: string | null
  parentFallback: string
  coachFallback: string
  replies: ThreadReply[]
}): ThreadMessage[] => {
  const parentLabel = authorLabel(parentName, parentFallback)
  return [
    {
      id: 'head',
      authorRole: 'parent',
      authorName: parentLabel,
      body: head.body,
      createdAt: head.createdAt ?? null,
    },
    ...replies.map((r) => ({
      id: String(r.id),
      authorRole: r.authorRole,
      authorName: authorLabel(
        relationName(r.author),
        r.authorRole === 'coach' ? coachFallback : parentLabel,
      ),
      body: r.body,
      createdAt: r.createdAt ?? null,
    })),
  ]
}
