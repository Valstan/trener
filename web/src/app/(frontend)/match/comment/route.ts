import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'
import { authorNameOf } from '@/lib/authorName'
import { authorRoleOf } from '@/lib/authorRole'
import { parseIdNumber } from '@/lib/clientInput'
import { MAX_COMMENT_BODY, clientTextBadInput, parseClientText } from '@/lib/clientText'
import { relId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

export const POST = async (req: Request): Promise<Response> => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: req.headers })
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const raw = await readJsonBody(req)
  // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
  // Раньше стояла проверка только «typeof number && isInteger»: отрицательный id
  // проходил и выглядел как «нет такого матча» (404), а не как «плохой ввод».
  const matchId = parseIdNumber(raw.matchId)
  if (matchId == null) return NextResponse.json({ ok: false }, { status: 400 })
  // Текст комментария — по канону (lib/clientText.ts). Раньше здесь стояло
  // `raw.body.trim().slice(0, 2000)`: ТИХОЕ усечение — автор видел «отправлено»,
  // а в чате матча лежал обрезанный комментарий без хвоста.
  const bodyText = parseClientText(raw.body, MAX_COMMENT_BODY)
  if (!bodyText.ok) {
    return NextResponse.json(clientTextBadInput(bodyText.problem, bodyText.max), { status: 400 })
  }
  try {
    // disableErrors: «нет такого матча» или «не твой» — это null (404), а сбой базы —
    // исключение. Раньше сбой базы давал тот же 403, что и отказ по делу, и по
    // журналу одно от другого было не отличить.
    const match = await payload.findByID({
      collection: 'matches',
      id: matchId,
      depth: 0,
      user,
      overrideAccess: false,
      disableErrors: true,
    })
    if (!match) return NextResponse.json({ ok: false }, { status: 404 })
    // Роль автора — канон (lib/authorRole.ts). Раньше здесь стояла своя копия
    // правила, в которой персоналом считался ТОЛЬКО владелец сети: админ филиала
    // открывал матч своей группы (read-скоуп это разрешает), видел форму
    // комментария и получал 403 — форму, которую нельзя было отправить.
    const authorRole = authorRoleOf(user)
    if (!authorRole) return NextResponse.json({ ok: false }, { status: 403 })
    // user — иначе demoGuestLimit хук не увидит демо-автора и лимит 5 не сработает (C2).
    // Имя автора — по канону (lib/authorName.ts).
    await payload.create({ collection: 'match-comments', data: { match: match.id, group: relId(match.group)!, author: user.id, authorName: authorNameOf(user, 'Участник'), authorRole, body: bodyText.value }, user, overrideAccess: true })
    return NextResponse.json({ ok: true })
  } catch (err) {
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    // Причина не теряется: раньше любой неопознанный сбой уходил в 403 без записи
    // в журнал — «не отправилось» и «база упала» выглядели одинаково.
    console.error('[match/comment]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
