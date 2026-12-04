import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isStaffRole } from '@/access/roles'
import { staffCanManageGroup } from '@/lib/groupScope'
import { apiErrorResponse } from '@/lib/apiErrorResponse'
import { groupChildren, parentIdsOfGroups } from '@/lib/groupChildren'
import { buildSessionsCreatedMessage } from '@/lib/push/message'
import { pushToUsers } from '@/lib/push/fanout'
import { MAX_OCCURRENCES } from '@/lib/repeatSchedule'
import { parseSessionBatch, parseSessionCreate, parseSessionPatch, SESSION_RANGE_ERROR } from '@/lib/sessionInput'
import { readJsonBody } from '@/lib/requestBody'

// Фронтовый composer расписания (дорожная карта после #64): тренер заводит/правит/
// отменяет тренировки без Payload-админки.
//
// POST  { groupId, startDate, endDate?, location?, note? } → новая planned-сессия
//       (создание — не волна, trackSessionChange игнорит operation=create).
// PATCH { sessionId, startDate?, endDate?, location?, note?, cancel? } → правка/отмена;
//       ядро M2 само поднимает волну (diff → status-флип → фан-аут пуш/ack/coverage).
//
// #015-владение: create — ручная проверка «тренер заводит только в свои группы» (как
// /coach/match); update — через payload.update с user+overrideAccess:false, гейт
// adminOrCoachOwnGroup коллекции.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    // Персонал школы — по канону (access/roles.ts, isStaffRole): владелец сети,
    // админ филиала, тренер. Границы (чьи группы) — лестница ниже.
    if (!user || !isStaffRole(user)) return NextResponse.json({ ok: false }, { status: 401 })

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и разбор входа сам даёт 400 «плохой ввод».
    const raw = await readJsonBody(req)
    // Форма с повторами шлёт `occurrences[]`; одиночное создание — прежний контракт.
    const hasOccurrences =
      typeof raw === 'object' && raw !== null && Array.isArray((raw as Record<string, unknown>).occurrences)
    const single = hasOccurrences ? null : parseSessionCreate(raw)
    const batch = hasOccurrences ? parseSessionBatch(raw, MAX_OCCURRENCES) : null
    const input = batch ?? (single ? { ...single, occurrences: [{ startDate: single.startDate, endDate: single.endDate }] } : null)
    if (!input) return NextResponse.json({ ok: false }, { status: 400 })

    // Скоуп группы — одна лестница (lib/groupScope): живой владелец — любая, admin и
    // ДЕМО-владелец — свой филиал, тренер — свои группы. Раньше `if (!isOwner)` пропускал
    // демо-владельца к живым группам (D-029/#166, 23.08) — вместе с пушами живым родителям.
    if (!(await staffCanManageGroup(payload, user, input.groupId))) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }

    // Последовательно, а не Promise.all: сотня параллельных create на одном ядре
    // прод-хоста — ровно тот спайк, которого мы избегаем (аудит 30.07 §3).
    for (const occ of input.occurrences) {
      await payload.create({
        collection: 'training-sessions',
        data: {
          group: input.groupId,
          startDate: occ.startDate,
          endDate: occ.endDate,
          location: input.location,
          note: input.note,
          status: 'planned',
        },
        // user — иначе demoGuestLimit хук не увидит демо-автора и лимит 5 не сработает (C2).
        user,
        overrideAccess: true,
      })
    }

    // Пуш «в расписании появились тренировки» — ОДИН на запрос, а не на занятие:
    // хук на create слал бы до 120 пушей за один клик по форме с повторами.
    // Push-only, без Notification: ack-очередь остаётся у изменений (ров M2).
    // Best-effort — сбой рассылки не отменяет уже созданные занятия.
    try {
      const children = await groupChildren(payload, [input.groupId], { limit: 1000 })
      const parents = parentIdsOfGroups(children)
      const message = buildSessionsCreatedMessage(input.occurrences.length)
      await pushToUsers(payload, parents, message, {
        context: { groupId: input.groupId },
        errorText: '[coach/session] пуш родителям о новых тренировках не отправлен',
      })
      payload.logger.info(
        `[coach/session] group ${input.groupId}: создано ${input.occurrences.length}, пуш ${parents.length} родителям`,
      )
    } catch (err) {
      payload.logger.error({ err, groupId: input.groupId }, '[coach/session] пуш о новых тренировках не отправлен')
    }

    return NextResponse.json({ ok: true, created: input.occurrences.length })
  } catch (err) {
    console.error('[coach/session POST]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}

export const PATCH = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    // Персонал школы — по канону (access/roles.ts, isStaffRole). Граница группы —
    // гейт коллекции (adminOrCoachOwnGroup): он же отвечает, чужую ли группу трогать.
    if (!user || !isStaffRole(user)) return NextResponse.json({ ok: false }, { status: 401 })

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и разбор входа сам даёт 400 «плохой ввод».
    const raw = await readJsonBody(req)
    const input = parseSessionPatch(raw)
    if (!input) return NextResponse.json({ ok: false }, { status: 400 })

    try {
      await payload.update({
        collection: 'training-sessions',
        id: input.sessionId,
        data: input.data,
        user,
        overrideAccess: false,
      })
    } catch (err) {
      // Гейт диапазона дат (hooks/guardSessionRange.ts): тренировка есть, просто
      // окончание вышло раньше начала — это 400 с текстом, а не «не найдено».
      if (err instanceof Error && err.message.includes(SESSION_RANGE_ERROR)) {
        return NextResponse.json({ ok: false, error: SESSION_RANGE_ERROR }, { status: 400 })
      }
      // Not found ИЛИ чужая группа — не различаем (анти-enumeration, как /parent/ack).
      return NextResponse.json({ ok: false }, { status: 404 })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[coach/session PATCH]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
