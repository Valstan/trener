import type { Payload } from 'payload'

import type { Group } from '@/payload-types'

import { readByIdOrNull } from './dbRead'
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

// Загрузить группу и вернуть id её тренеров — «кто тренеры этой группы» целиком.
//
// Загрузка группы была продублирована в трёх фан-аутах (fanOutQuestion,
// fanOutQuestionReply, fanOutMatchComment): каждый сам звал findByID по группам и
// сам разбирал результат через groupCoachIds. Копии разошлись не в правиле, а в
// мелочи: кто-то ловил NotFound через .catch(() => null), кто-то полагался на
// «группа не нашлась — тренеров нет». Правило одно — здесь.
//
// Служебное чтение: overrideAccess (G90 — иначе чтение групп снова дёрнуло бы их
// access). Группа не нашлась — пустой список: «тренеров нет» и «группы нет» для
// отправителя пуша одно и то же.
//
// СБОЙ БАЗЫ — НЕ «группы нет»: читаем через канон (lib/dbRead.ts), причина уходит в
// журнал. Раньше `.catch(() => null)` делал сбой базы неотличимым от «группы нет» —
// вопрос тренера или комментарий к матчу оставался без пуша тренерам, и по журналу
// было не видно, что тренер просто не узнал.
export const groupCoaches = async (
  payload: Payload,
  groupId: number | string,
): Promise<number[]> => {
  const group = await readByIdOrNull<Group>(
    payload,
    { collection: 'groups', id: groupId },
    {
      context: { groupId },
      errorText: '[push] группа не прочиталась — тренеры не узнали',
    },
  )
  return groupCoachIds(group)
}
