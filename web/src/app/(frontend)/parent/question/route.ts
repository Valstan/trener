import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'

import { isParent } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { MAX_QUESTION_BODY, clientTextBadInput, parseClientText } from '@/lib/clientText'
import { ownChildrenWhere } from '@/lib/ownChildren'
import { relId, sameId } from '@/lib/relId'
import { consentRequiredResponse } from '@/lib/consentGate'
import { readJsonBody } from '@/lib/requestBody'

// POST { groupId, body, sessionId? } → вопрос родителя тренеру (M3-PR11, суррогат чата).
// #015: родитель спрашивает ТОЛЬКО по группе, где есть его ребёнок (проверяем владение).
// create через local API с overrideAccess (автор/статус — server-set); afterChange-хук
// (fanOutQuestion) делает best-effort пуш тренерам группы. server-mediated, как /parent/rsvp.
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
    const parsed = await readJsonBody(req)
    // Идентификаторы — по канону (lib/clientInput.ts): положительное целое.
    const groupId = parseIdNumber(parsed.groupId)
    const body = parsed.body
    const sessionId = parseIdNumber(parsed.sessionId)

    if (groupId == null) return NextResponse.json({ ok: false }, { status: 400 })
    // Текст вопроса — по канону (lib/clientText.ts). Раньше маршрут проверял
    // только «непусто», и слишком длинный вопрос ловился валидацией Payload:
    // 400 с ВНУТРЕННИМ английским текстом — клиентский мусор выглядел как
    // «ошибка сервера». Теперь это 400 «плохой ввод».
    const bodyText = parseClientText(body, MAX_QUESTION_BODY)
    if (!bodyText.ok) {
      return NextResponse.json(clientTextBadInput(bodyText.problem, bodyText.max), { status: 400 })
    }

    // Владение: у родителя есть ребёнок в этой группе.
    // Правило «чьи это дети» — канон (lib/ownChildren.ts).
    const owned = await payload.find({
      collection: 'players',
      where: { and: [ownChildrenWhere(user.id), { group: { equals: groupId } }] },
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    if (!owned.docs.length) return NextResponse.json({ ok: false }, { status: 403 })

    // Опц. контекст-сессия: принимаем, только если она из этой же группы.
    // disableErrors: «нет такой сессии» — null (вопрос уходит без контекста), а сбой
    // базы — исключение: раньше `.catch(() => null)` тихо создавал вопрос БЕЗ
    // контекста сессии, и по журналу это не было видно.
    let sessionRel: number | undefined
    if (sessionId != null) {
      const s = await payload.findByID({
        collection: 'training-sessions',
        id: sessionId,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
      })
      // Сравнение id'ов — по канону (lib/relId.ts, sameId). Раньше здесь стояло
      // строгое `relId(s.group) === groupId` — своя форма того же правила.
      if (s && sameId(relId(s.group), groupId)) sessionRel = sessionId
    }

    await payload.create({
      collection: 'questions',
      data: {
        parent: user.id,
        group: groupId,
        ...(sessionRel != null ? { session: sessionRel } : {}),
        body: bodyText.value,
        status: 'new',
      },
      // user — иначе demoGuestLimit хук не увидит демо-автора и лимит 5 не сработает (C2).
      user,
      overrideAccess: true,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[parent/question]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
