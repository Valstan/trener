import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { adminBranchId, coachGroupIds, isCoach, isFullOwner } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { canMoveAcrossBranch, canTargetGroup } from '@/lib/playerGroupMove'
import { resolvePlayerBranch } from '@/lib/playerBranch'
import { relId, sameId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

// PATCH { playerId, groupId } → перевести ребёнка в группу.
//
// Две границы (канон — lib/playerGroupMove.ts):
//   1. право вести ЦЕЛЕВУЮ группу: владелец сети — любая; админ филиала — группа
//      СВОЕГО филиала; тренер — СВОЯ группа;
//   2. граница филиала (аудит #057, вектор b): перенос не уводит ребёнка в чужой
//      филиал. Филиал РЕБЁНКА — по канону (lib/playerBranch.ts): филиал ЕГО
//      ГРУППЫ, иначе собственный филиал ребёнка.
//
// ⚠️ Раньше граница 2 считала филиал ребёнка по СОБСТВЕННОМУ полю `players.branch`
// (мимо канона). У ребёнка, уже состоящего в группе, это поле пусто — оно нужно
// только безгрупповым, — поэтому сравнение с филиалом целевой группы было истинно
// ВСЕГДА ⇒ 403: перевести ребёнка в группу мог только владелец сети, а тренер и
// админ филиала — нет (на экране «Не удалось перевести — попробуйте ещё раз.»).
// По канону филиал известен от группы, и перенос внутри своего филиала работает,
// а кросс-филиальный — по-прежнему закрыт.
//
// Порядок проверок сохранён: право вести цель решается ДО чтения ребёнка (отказ
// по цели не зависит от того, существует ли ребёнок), чтение ребёнка — скоупом
// вызывающего (тренеру отдаст только ребёнка его групп).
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
  // ФОРМА — числовая (parseIdNumber): тело запроса — это JSON, и тип значения
  // здесь часть контракта (канон, lib/clientInput.ts). Текстовая форма
  // (parseIdParam) — для значений, которые могут прийти текстом: URL-параметр,
  // query, cookie.
  const playerId = parseIdNumber(body.playerId)
  const groupId = parseIdNumber(body.groupId)
  if (playerId == null || groupId == null) {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  try {
    // Целевая группа — ОДИН раз и с disableErrors: «нет такой группы» — null
    // (штатный 404), а сбой базы — исключение (500 + причина в журнале). Раньше
    // группа читалась ДВАЖДЫ, причём первое чтение шло без disableErrors и ВНЕ
    // try/catch: «нет такой группы» давало необработанное исключение Payload —
    // 500 без строки в журнале, и по журналу это было не отличить от сбоя базы
    // (тот же класс, что закрыт в промте КАРМАНА #693).
    const targetGroup = await payload.findByID({
      collection: 'groups',
      id: groupId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    if (!targetGroup) return NextResponse.json({ ok: false }, { status: 404 })
    const targetBranch = relId(targetGroup.branch)

    // Право вести ЦЕЛЬ — до чтения ребёнка (как было).
    //
    // isFullOwner, не isOwner: демо-владелец скоупится демо-филиалом (D-029/#166),
    // иначе мог бы переместить демо-ребёнка в живой филиал (демо→живое протекание).
    const fullOwner = isFullOwner(user)
    const adminBranch = adminBranchId(user)
    // Тренер: целевая группа должна быть ЕГО СОБСТВЕННОЙ. Список своих групп
    // читаем только когда он вообще может быть решающим (иначе лишний запрос).
    // Сравнение id'ов — по канону (lib/relId.ts, sameId). Раньше здесь стояло
    // строгое `.includes(groupId)` — своя форма того же правила (6 ≠ '6').
    const coachOwnTargetGroup =
      !fullOwner && isCoach(user)
        ? (await coachGroupIds({ payload }, user.id)).some((id) => sameId(id, groupId))
        : false
    if (
      !canTargetGroup({
        fullOwner,
        adminBranchId: adminBranch,
        coachOwnTargetGroup,
        targetBranchId: targetBranch,
      })
    ) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }

    // Ребёнок — под ролью вызывающего: тренеру отдаст только ребёнка его групп.
    // disableErrors: «нет такого ребёнка» или «не в твоём скоупе» — это null (штатный
    // 404), а сбой базы — исключение (500 + причина в журнале). Раньше оба случая
    // (нет записи И сбой базы) давали один и тот же 404, и по журналу нельзя было
    // их различить.
    const player = await payload.findByID({
      collection: 'players',
      id: playerId,
      depth: 0,
      user,
      overrideAccess: false,
      disableErrors: true,
    })
    if (!player) return NextResponse.json({ ok: false }, { status: 404 })

    // Филиал РЕБЁНКА — по канону (lib/playerBranch.ts): филиал ЕГО ГРУППЫ, иначе
    // собственный филиал ребёнка.
    const { branchId: playerBranch } = await resolvePlayerBranch(payload, player)
    if (
      !canMoveAcrossBranch({
        fullOwner,
        targetBranchId: targetBranch,
        playerBranchId: playerBranch,
      })
    ) {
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
