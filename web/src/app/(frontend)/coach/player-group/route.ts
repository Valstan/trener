import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { adminBranchId, coachGroupIds, isCoach, isFullOwner } from '@/access/roles'
import { parseIdParam } from '@/lib/clientInput'
import { relId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

export const PATCH = async (req: Request): Promise<Response> => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user) return NextResponse.json({ ok: false }, { status: 401 })
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  // Идентификаторы — по канону (lib/clientInput.ts): положительное целое.
  // id 0 — не строка (Number('') и Number(null) дают 0, а 0 проходит проверку
  // «целое»): такой запрос — мусорный ввод, а не «перевести ребёнка №0».
  const playerId = parseIdParam(body.playerId)
  const groupId = parseIdParam(body.groupId)
  if (playerId == null || groupId == null) {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  // isFullOwner, не isOwner: демо-владелец скоупится демо-филиалом (D-029/#166), иначе
  // мог бы переместить демо-ребёнка в живой филиал (демо→живое протекание).
  let allowed = isFullOwner(user)
  const branch = adminBranchId(user)
  if (!allowed && branch != null) {
    const group = await payload.findByID({ collection: 'groups', id: groupId, depth: 0, overrideAccess: true })
    allowed = relId(group.branch) === branch
  }
  if (!allowed && isCoach(user)) allowed = (await coachGroupIds({ payload } as never, user.id)).includes(groupId)
  if (!allowed) return NextResponse.json({ ok: false }, { status: 403 })

  try {
    // disableErrors: «нет такого ребёнка» или «не в твоём скоупе» — это null, а не
    // исключение. Раньше оба случая (нет записи И сбой базы) давали один и тот
    // же 404, и по журналу нельзя было их различить.
    const [player, targetGroup] = await Promise.all([
      payload.findByID({ collection: 'players', id: playerId, depth: 0, user, overrideAccess: false, disableErrors: true }),
      payload.findByID({ collection: 'groups', id: groupId, depth: 0, overrideAccess: true, disableErrors: true }),
    ])
    if (!player || !targetGroup) return NextResponse.json({ ok: false }, { status: 404 })
    const playerBranch = relId(player.branch)
    const targetBranch = relId(targetGroup.branch)
    // Аудит #057 (вектор b): при player.branch === null (поле nullable; createInOwnGroup
    // его не требует) проверка короткого замыкалась и кросс-филиальный перенос проходил.
    // Ветка без филиала у ребёнка не означает «переноси куда угодно» — сверяем всегда.
    if (!isFullOwner(user) && targetBranch !== playerBranch) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }
    // user обязателен: без него хуки (demoGuestLimit, трекинг) видят req.user === null —
    // тот же класс, что уже отмечен в /chat/topic и /parent/question.
    await payload.update({ collection: 'players', id: playerId, data: { group: groupId, branch: targetBranch ?? undefined }, overrideAccess: true, user })
    return NextResponse.json({ ok: true })
  } catch (err) {
    // Причина не теряется: раньше ошибка гасилась молча и уходила в 404 — сбой
    // базы выглядел как «нет такого ребёнка».
    payload.logger.error({ err, playerId, groupId }, '[coach/player-group] перевод ребёнка в группу не удался')
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
