import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { markTopicRead } from '@/lib/chatRead'
import { parseIdNumber } from '@/lib/clientInput'
import { consentRequiredResponse } from '@/lib/consentGate'
import { readJsonBody } from '@/lib/requestBody'

// POST { topicId } → «прочитал тему до сейчас» (M9). Идемпотентно: у пары
// (участник × тема) одна запись, повторный вызов двигает момент вперёд.
//
// Участие проверяем чтением темы ПОД ролью (overrideAccess:false) — не участник
// не отметит прочтение чужой темы. Сама запись служебная, пишется overrideAccess:
// у пользователя нет права create на chat-reads, и это правильно — иначе он мог бы
// подделать отметку за другого.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user) return NextResponse.json({ ok: false }, { status: 401 })
    // 152-ФЗ: родитель без согласия не подтверждает и не спрашивает (аудит #057 (c)).
    const consentGate = await consentRequiredResponse(payload, user)
    if (consentGate) return consentGate

    // Тело — через канон (lib/requestBody.ts). Раньше тело читалось как
    // `((await req.json()) as …).topicId`: тело `null` — ВАЛИДНЫЙ JSON, req.json()
    // его не бросает, и разыменовывание падало TypeError'ом → 500 вместо 400.
    const body = await readJsonBody(req)
    // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
    // Раньше здесь стояла своя проверка «typeof number && isInteger && > 0».
    const topicId = parseIdNumber(body.topicId)
    if (topicId == null) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    // Участие проверяем чтением темы ПОД ролью (overrideAccess:false) — не участник
    // не отметит прочтение чужой темы. disableErrors: «нет темы» или «не наша» —
    // это null, а не исключение: иначе сбой базы выглядел бы так же, как отказ
    // (раньше оба случая давали 404, и по журналу нельзя было их различить).
    const topic = await payload.findByID({
      collection: 'chat-topics',
      id: topicId,
      depth: 0,
      user,
      overrideAccess: false,
      disableErrors: true,
    })
    if (!topic) return NextResponse.json({ ok: false }, { status: 404 })

    await markTopicRead(payload, user.id, topicId)

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[chat/read POST]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
