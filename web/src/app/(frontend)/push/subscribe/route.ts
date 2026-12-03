import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { readJsonBody } from '@/lib/requestBody'

// POST { subscription: PushSubscriptionJSON, platform? } → сохранить web-push подписку
// текущего пользователя (Devices). user берётся из сессии (не из клиента) — нельзя
// подписать чужой аккаунт. Дедуп по endpoint (unique): повторная подписка того же
// браузера обновляет запись, а не плодит. server-mediated (#015): прямой create закрыт.
export const dynamic = 'force-dynamic'

type SubJSON = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user) return NextResponse.json({ ok: false }, { status: 401 })
    // Демо-юзер не подписывается на пуш: демо-тур не должен будить чужой телефон
    // (D-029/#133). Без этой записи sendPushToUser и так бы не нашёл устройств,
    // но 403 явно и сразу говорит клиенту, что подписки в демо не будет.
    if ((user as { demo?: boolean }).demo) {
      return NextResponse.json({ ok: false, reason: 'demo' }, { status: 403 })
    }

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает 400 «плохой ввод».
    const body = await readJsonBody(req)
    const sub = body.subscription as SubJSON | undefined
    const platform = typeof body.platform === 'string' ? body.platform : undefined

    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint : ''
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh : ''
    const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth : ''
    if (!endpoint || !p256dh || !auth) return NextResponse.json({ ok: false }, { status: 400 })

    const userAgent = req.headers.get('user-agent') ?? undefined
    const data = { user: user.id, endpoint, p256dh, auth, platform, userAgent, failureCount: 0 }

    // upsert по endpoint (unique): тот же браузер мог быть привязан к другому юзеру.
    const existing = await payload.find({
      collection: 'devices',
      where: { endpoint: { equals: endpoint } },
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    if (existing.docs[0]) {
      await payload.update({ collection: 'devices', id: existing.docs[0].id, data, overrideAccess: true })
    } else {
      await payload.create({ collection: 'devices', data, overrideAccess: true })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[push/subscribe]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
