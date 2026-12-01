import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { buildRsvpReminderMessage } from '@/lib/push/message'
import { pushToUser } from '@/lib/push/fanout'
import { relId } from '@/lib/relId'
import { REMINDER_WINDOW_MS, rsvpKey, selectReminderParents, sessionNeedsReminder, type PlayerSlot } from '@/lib/rsvp'
import { timingSafeEqualStr } from '@/lib/timingSafeEqualStr'

// Cron: напоминание RSVP-нереспондентам по ближайшим тренировкам (окно 48ч).
// H3: ТОЛЬКО RSVP-нереспонденты — НЕ ack-эскалация (она вне M2, её закрывает
// coverage-экран: тренер сам звонит). Best-effort пуш (in-app очередь первична).
//
// Дедуп: одна отметка rsvpReminderSentAt на сессию — иначе окно 48 ч при ежедневном
// таймере накрывает одну тренировку двумя прогонами и родитель получает дубль.
//
// Секрет-гард (#008/#011): CRON_SECRET в env; вызов ТОЛЬКО заголовком x-cron-secret.
// Ветка `?secret=` удалена (аудит #057, вектор f): секрет в query-строке попадает в
// access-лог прокси, историю браузера и Referer; systemd-юниты шлют заголовком с самого
// начала, а ручной вызов по docs/cron.md переведён на curl с заголовком.
// Нет CRON_SECRET → эндпоинт ОТКЛЮЧЁН (403), чтобы его нельзя было дёрнуть открыто.
export const dynamic = 'force-dynamic'

const handle = async (req: Request): Promise<Response> => {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, reason: 'disabled' }, { status: 403 })
  const provided = req.headers.get('x-cron-secret')
  // Сравнение постоянного времени: 256-битный секрет удалённым перебором не берётся,
  // но постоянное время — бесплатное улучшение (аудит #057, вектор a).
  if (!provided || !timingSafeEqualStr(provided, secret)) {
    return NextResponse.json({ ok: false }, { status: 401 })
  }

  try {
    const payload = await getPayload({ config })
    const now = Date.now()
    const found = await payload.find({
      collection: 'training-sessions',
      where: {
        and: [
          { startDate: { greater_than: new Date(now).toISOString() } },
          { startDate: { less_than: new Date(now + REMINDER_WINDOW_MS).toISOString() } },
          { status: { not_equals: 'cancelled' } },
          { rsvpReminderSentAt: { exists: false } },
        ],
      },
      depth: 0,
      pagination: false,
      limit: 500,
      overrideAccess: true,
    })
    // Пояс + подтяжки: where уже отфильтровал, предикат держит границы под тестами.
    const docs = found.docs.filter((s) => sessionNeedsReminder(s, now))

    if (!docs.length) return NextResponse.json({ ok: true, sessions: 0, reminders: 0 })

    const sessionIds = docs.map((s) => s.id)
    const groupIds = [...new Set(docs.map((s) => relId(s.group)).filter((v): v is number => v != null))]

    // дети предстоящих групп → слоты (session × player × parent)
    const players = groupIds.length
      ? (
          await payload.find({
            collection: 'players',
            where: { group: { in: groupIds } },
            depth: 0,
            pagination: false,
            limit: 5000,
            overrideAccess: true,
          })
        ).docs
      : []
    const playersByGroup = new Map<number, typeof players>()
    for (const p of players) {
      const g = relId(p.group)
      if (g == null) continue
      const list = playersByGroup.get(g) ?? []
      list.push(p)
      playersByGroup.set(g, list)
    }
    const slots: PlayerSlot[] = []
    for (const s of docs) {
      const g = relId(s.group)
      for (const p of (g != null && playersByGroup.get(g)) || []) {
        slots.push({ sessionId: s.id, playerId: p.id, parentId: relId(p.parent) })
      }
    }

    // уже ответившие (session × player)
    const rsvps = await payload.find({
      collection: 'rsvps',
      where: { session: { in: sessionIds } },
      depth: 0,
      pagination: false,
      limit: 5000,
      overrideAccess: true,
    })
    const responded = new Set(
      rsvps.docs.map((r) => rsvpKey(relId(r.session) ?? -1, relId(r.player) ?? -1)),
    )

    const targets = selectReminderParents(slots, responded)
    const message = buildRsvpReminderMessage()
    let reminders = 0
    for (const parentId of targets) {
      // 'strict' — поведение прогона сохранено: упавшая отправка валит прогон
      // (500), отметка «напоминание отправлено» не ставится, systemd повторит.
      const result = await pushToUser(payload, parentId, message, {
        context: { sessions: docs.length },
        errorText: '[cron/rsvp] пуш-напоминание не отправлен',
        onError: 'strict',
      })
      if (result === 'ok') reminders++
    }

    // Отметка «напоминание отправлено» — на КАЖДУЮ сессию прогона (даже если все
    // родители уже ответили: прогон её накрыл, второй раз не нужна). Best-effort.
    //
    // ⚠️ Сбой записи отметки больше НЕ молчит: отметка — ключ дедупа, и без неё
    // следующий прогон пришлёт РОВНО ТЕ ЖЕ напоминания тем же родителям (дубль
    // пользователю), и по журналу было невозможно понять, откуда дубль взялся.
    const sentAt = new Date(now).toISOString()
    for (const s of docs) {
      await payload
        .update({ collection: 'training-sessions', id: s.id, data: { rsvpReminderSentAt: sentAt }, overrideAccess: true })
        .catch((err) => {
          payload.logger.error(
            { err, sessionId: s.id },
            '[cron/rsvp] отметка «напоминание отправлено» не записана — следующий прогон пришлёт напоминание повторно',
          )
        })
    }

    payload.logger.info(`[cron/rsvp] sessions=${docs.length} targets=${targets.length} sent=${reminders}`)
    return NextResponse.json({ ok: true, sessions: docs.length, targets: targets.length, reminders })
  } catch (err) {
    console.error('[cron/rsvp-reminders]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}

export const GET = handle
export const POST = handle
