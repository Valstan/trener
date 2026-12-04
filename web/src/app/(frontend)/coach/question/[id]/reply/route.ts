import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'

import { isStaffRole } from '@/access/roles'
import { parseIdParam } from '@/lib/clientInput'
import { MAX_REPLY_BODY, clientTextBadInput, parseClientText } from '@/lib/clientText'
import { staffCanManageGroup } from '@/lib/groupScope'
import { relId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

// POST { body } → ответ тренера в нитке чата M4. #015: тренер отвечает ТОЛЬКО на
// вопросы своих групп (как /coach/question/[id]/status). Создание сообщения +
// статус головы → answered; afterChange-хук (fanOutQuestionReply) пушит родителю.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    // Персонал школы — по канону (access/roles.ts, isStaffRole): владелец сети,
    // админ филиала, тренер. Границы (чьи группы) — лестница ниже.
    if (!user || !isStaffRole(user)) return NextResponse.json({ ok: false }, { status: 401 })

    const { id } = await ctx.params
    // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояла проверка только «isInteger»: id 0 проходил и вопрос не находился
    // (404 «вопрос не найден») — клиентский мусор выглядел как «записи нет».
    const questionId = parseIdParam(id)
    if (questionId == null) return NextResponse.json({ ok: false }, { status: 400 })

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает 400 «плохой ввод».
    const parsed = await readJsonBody(req)
    // Текст ответа — по канону (lib/clientText.ts). Раньше здесь стояло
    // `parsed.body.trim().slice(0, 1000)` — ТИХОЕ усечение: тренер видел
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
    if (!question) return NextResponse.json({ ok: false }, { status: 404 })

    const groupId = relId(question.group)
    const parentId = relId(question.parent)
    if (groupId == null || parentId == null) return NextResponse.json({ ok: false }, { status: 404 })

    // Владение: группа вопроса — среди групп тренера (admin — любой).
    // Лестница lib/groupScope: живой владелец — любая; демо-владелец/admin — свой филиал;
    // тренер — свои. `if (!isOwner)` пропускал демо-владельца к живым вопросам (D-029/#166).
    if (!(await staffCanManageGroup(payload, user, groupId))) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }

    await payload.create({
      collection: 'question-messages',
      data: {
        question: questionId,
        group: groupId,
        parent: parentId,
        author: user.id,
        authorRole: 'coach',
        body: bodyText.value,
      },
      // user — иначе demoGuestLimit хук не увидит демо-автора и лимит 5 не сработает (C2).
      user,
      overrideAccess: true,
    })

    await payload.update({
      collection: 'questions',
      id: questionId,
      data: { status: 'answered', answeredAt: new Date().toISOString() },
      overrideAccess: true,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[coach/question/reply]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
