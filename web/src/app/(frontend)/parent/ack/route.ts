import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isParent } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { decideAck } from '@/lib/notifications/ack'
import { relId } from '@/lib/relId'
import { consentRequiredResponse } from '@/lib/consentGate'
import { readJsonBody } from '@/lib/requestBody'

// POST { notificationId } → родитель подтверждает («вижу») уведомление об изменении.
// M8: статус двигается только вперёд и только владельцем. Сервер берёт parent из
// сессии, грузит уведомление overrideAccess, сверяет владение+статус (decideAck),
// затем overrideAccess-update. Это закрывает прямой client-PATCH (update=adminOnly).
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user || !isParent(user)) return NextResponse.json({ ok: false }, { status: 401 })
    // 152-ФЗ: родитель без согласия не подтверждает и не спрашивает (аудит #057 (c)).
    const consentGate = await consentRequiredResponse(payload, user)
    if (consentGate) return consentGate

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает 400 «плохой ввод».
    const body = await readJsonBody(req)
    // Идентификатор уведомления — по канону (lib/clientInput.ts): положительное
    // целое. Раньше принимался ЛЮБОЙ номер И ЛЮБАЯ строка («abc» проходило как
    // строка и уходило в поиск по базе), а 0 и отрицательные — как «целые».
    // ФОРМА — числовая (parseIdNumber): тело запроса — это JSON, и тип значения
    // здесь часть контракта (канон, lib/clientInput.ts).
    const notificationId = parseIdNumber(body.notificationId)
    if (notificationId == null) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    // disableErrors: «нет такого уведомления» — это null (штатный ответ 404), а сбой
    // базы — исключение (500 + причина в журнале). Раньше `.catch(() => null)` делал
    // оба случая одинаковыми, и по журналу было не отличить «уведомления нет» от
    // «упала база» (тот же класс, что закрыт в промте КАРМАНА #693 для других
    // маршрутов; здесь гейт его не видел — он ловил try/catch, а не findByID).
    const notif = await payload.findByID({
      collection: 'notifications',
      id: notificationId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })

    const decision = decideAck(notif ? { parent: relId(notif.parent), status: notif.status } : null, user.id)
    if (decision.action === 'reject') {
      return NextResponse.json({ ok: false, reason: decision.reason }, { status: decision.status })
    }
    if (decision.action === 'ack') {
      await payload.update({
        collection: 'notifications',
        id: notificationId,
        data: { status: 'acked', ackedAt: new Date().toISOString() },
        overrideAccess: true,
      })
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[parent/ack]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
