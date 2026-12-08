import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'

import { isParent } from '@/access/roles'
import { parseIdParam } from '@/lib/clientInput'
import { MAX_REPLY_BODY, clientTextBadInput, parseClientText } from '@/lib/clientText'
import { relId, sameId } from '@/lib/relId'
import { consentRequiredResponse } from '@/lib/consentGate'
import { readJsonBody } from '@/lib/requestBody'

// POST { body } → реплика родителя в СВОЕЙ нитке чата M4. #015: владение —
// question.parent === user (404 без различения not-found/чужая, анти-enumeration).
// Статус головы → new (тренеру нужно снова взглянуть); afterChange-хук
// (fanOutQuestionReply) пушит тренерам группы.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user || !isParent(user)) return NextResponse.json({ ok: false }, { status: 401 })
    // 152-ФЗ: родитель без согласия не подтверждает и не спрашивает (аудит #057 (c)).
    const consentGate = await consentRequiredResponse(payload, user)
    if (consentGate) return consentGate

    const { id } = await ctx.params
    // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояла проверка только «isInteger»: id 0 проходил и вопрос не находился
    // (404 «вопрос не найден») — клиентский мусор выглядел как «записи нет».
    const questionId = parseIdParam(id)
    if (questionId == null) return NextResponse.json({ ok: false }, { status: 400 })

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает 400 «плохой ввод».
    const parsed = await readJsonBody(req)
    // Текст реплики — по канону (lib/clientText.ts). Раньше здесь стояло
    // `parsed.body.trim().slice(0, 1000)` — ТИХОЕ усечение: родитель видел
    // «отправлено», а в нитке лежал обрезанный ответ, и хвост исчезал без слов.
    const bodyText = parseClientText(parsed.body, MAX_REPLY_BODY)
    if (!bodyText.ok) {
      return NextResponse.json(clientTextBadInput(bodyText.problem, bodyText.max), { status: 400 })
    }

    // disableErrors: «нет такого вопроса» — null (штатный 404), а сбой базы —
    // исключение (500 + причина в журнале).
    const question = await payload.findByID({
      collection: 'questions',
      id: questionId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    // Владение — по канону сравнения id'ов (lib/relId.ts, sameId): «6» и 6 — один id.
    // Раньше стояло `relId(question.parent) !== user.id` — своя форма того же правила.
    if (!question || !sameId(question.parent, user.id)) {
      return NextResponse.json({ ok: false }, { status: 404 })
    }

    const groupId = relId(question.group)
    if (groupId == null) return NextResponse.json({ ok: false }, { status: 404 })

    await payload.create({
      collection: 'question-messages',
      data: {
        question: questionId,
        group: groupId,
        parent: user.id,
        author: user.id,
        authorRole: 'parent',
        body: bodyText.value,
      },
      // user — иначе demoGuestLimit хук не увидит демо-автора и лимит 5 не сработает (C2).
      user,
      overrideAccess: true,
    })

    await payload.update({
      collection: 'questions',
      id: questionId,
      data: { status: 'new' },
      overrideAccess: true,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[parent/question/reply]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
