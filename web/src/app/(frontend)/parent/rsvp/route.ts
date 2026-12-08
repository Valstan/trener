import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isParent } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { sameId } from '@/lib/relId'
import { consentRequiredResponse } from '@/lib/consentGate'
import { readJsonBody } from '@/lib/requestBody'

// POST { sessionId, playerId, response: 'going'|'not_going' } → ответ родителя об
// участии ребёнка. #015: родитель отвечает ТОЛЬКО за своих детей (проверяем
// player.parent == сессия). Upsert по (session × player): повторный тап меняет ответ,
// не плодит записи. DB-UNIQUE (session, player) (C4, миграция dedup_unique_indexes)
// добивает гонку двух параллельных тапов: проигравший create словит violation → 500,
// родитель ретраит → попадёт в update-ветку. server-mediated.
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
    // Идентификаторы — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояла проверка только «typeof number»: id 0 проходил, и ответ не
    // находился — мусорный ввод выглядел как «нет такой тренировки».
    const sessionId = parseIdNumber(body.sessionId)
    const playerId = parseIdNumber(body.playerId)
    const response = body.response
    if (
      sessionId == null ||
      playerId == null ||
      (response !== 'going' && response !== 'not_going')
    ) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    // владение: ребёнок принадлежит этому родителю.
    // disableErrors: «нет такого ребёнка» — null (штатный 403), а сбой базы —
    // исключение (500 + причина в журнале). Раньше `.catch(() => null)` делал
    // оба случая одинаковыми: сбой базы выглядел как «не ваш ребёнок».
    const player = await payload.findByID({
      collection: 'players',
      id: playerId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    // Сравнение id'ов — по канону (lib/relId.ts, sameId): «6» и 6 — один id.
    // Раньше здесь стояло `relId(player.parent) !== user.id` — своя форма того же
    // правила: она приводила ЛЕВУЮ сторону к числу, а ПРАВУЮ (user.id) сравнивала
    // как есть, и строка с числом выглядели разными id.
    if (!player || !sameId(player.parent, user.id)) return NextResponse.json({ ok: false }, { status: 403 })

    // Аудит #057 (векторы b, c): тренировка должна быть ИЗ ГРУППЫ ребёнка. Раньше
    // sessionId не сверялся ни с существованием, ни с группой — родитель писал
    // «not_going» за своего ребёнка на любую тренировку сети, и запись падала в
    // coverage тренера чужого филиала (ср. /parent/question, где та же сверка есть).
    // Та же разметка, что и выше: «нет такой тренировки» — null (404), сбой базы —
    // исключение (500 + причина в журнале).
    const session = await payload.findByID({
      collection: 'training-sessions',
      id: sessionId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    if (!session) return NextResponse.json({ ok: false }, { status: 404 })
    // Та же группа — по канону id'ов (lib/relId.ts, sameId).
    if (!sameId(session.group, player.group)) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    const existing = await payload.find({
      collection: 'rsvps',
      where: { and: [{ session: { equals: sessionId } }, { player: { equals: playerId } }] },
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    const data = {
      session: sessionId,
      player: playerId,
      parent: user.id,
      response: response as 'going' | 'not_going',
      respondedAt: new Date().toISOString(),
    }
    if (existing.docs[0]) {
      await payload.update({ collection: 'rsvps', id: existing.docs[0].id, data, overrideAccess: true })
    } else {
      await payload.create({ collection: 'rsvps', data, overrideAccess: true })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[parent/rsvp]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
