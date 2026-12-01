import { relId } from './relId'

// Тренеры группы — ОДНО правило на проект.
//
// Правило («кто тренеры этой группы») было продублировано в трёх местах:
// `hooks/fanOutQuestion.ts`, `hooks/fanOutQuestionReply.ts` и `lib/chatRecipients.ts` —
// каждое со своей копией разбора связи `coaches` (hasMany) и своей фильтрацией.
//
// Копии разошлись: в `fanOutQuestion`/`fanOutQuestionReply` id тренеров приводились
// к числу через relId, а в `chatRecipients` — через `Number(relId(c))` с отдельной
// проверкой на null. Поведение сейчас одинаковое, но правило, размазанное по трём
// файлам, разойдётся снова при первой же правке одной из копий.
//
// Принимает ДОК группы (depth:0 — relation coaches приходит id'ами, depth:1 —
// объектами) и отдаёт id тренеров числами. Пустой/битый doc → пустой список:
// «тренеров нет» и «группа не нашлась» — одно и то же для отправителя пуша.
export const groupCoachIds = (group: { coaches?: unknown } | null | undefined): number[] => {
  const coaches = group?.coaches
  if (!Array.isArray(coaches)) return []
  return coaches.map((c) => relId(c)).filter((id): id is number => id != null)
}
