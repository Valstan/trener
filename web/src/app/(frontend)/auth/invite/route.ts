import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { hasRole } from '@/access/roles'
import { createInviteToken } from '@/lib/auth/invite'
import { branchCanAcceptConsents } from '@/lib/legal'
import { resolvePlayerBranch } from '@/lib/playerBranch'
import { serverBase } from '@/lib/serverBase'
import { readJsonBody } from '@/lib/requestBody'

// POST { playerId } → join-ссылка для приглашения родителя. Только персонал, и тренер —
// только для детей СВОИХ групп: проверяем не флагом роли, а попыткой прочитать Player
// ПОД ролью вызывающего (overrideAccess:false) — это переиспользует скоупинг #015
// (readPlayers вернёт ребёнка тренеру лишь если он в его группе).
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  let playerId: number | string = ''
  if (typeof body.playerId === 'string' || typeof body.playerId === 'number') {
    playerId = body.playerId
  }
  if (playerId === '' || playerId === undefined || playerId === null) {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!hasRole(user, 'owner', 'admin', 'coach')) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }

    // Доступ к ребёнку под ролью вызывающего: тренеру отдаст только его группу.
    // disableErrors: «нет такого ребёнка» ИЛИ «не твой» — это null (штатный 403),
    // а сбой базы — исключение (500 + причина в журнале). Раньше `.catch(() => null)`
    // делал все три случая одинаковыми.
    const player = await payload.findByID({
      collection: 'players',
      id: playerId,
      depth: 0,
      user,
      overrideAccess: false,
      disableErrors: true,
    })
    if (!player) return NextResponse.json({ ok: false }, { status: 403 })

    // Жёсткий гейт D-016: филиал без полных реквизитов и подписанного договора
    // поручения не приглашает родителей (иначе соберём привязки без права на согласие).
    // Филиал ребёнка — по общему правилу (lib/playerBranch.ts): филиал ЕГО группы,
    // иначе собственный филиал ребёнка.
    const { branchId } = await resolvePlayerBranch(payload, player)
    const branch =
      branchId != null
        ? await payload.findByID({
            collection: 'branches',
            id: branchId,
            depth: 0,
            overrideAccess: true,
            disableErrors: true,
          })
        : null
    if (!branch || !branchCanAcceptConsents(branch)) {
      return NextResponse.json(
        { ok: false, error: 'Филиал ещё не завершил юридическое подключение — приглашать родителей пока нельзя' },
        { status: 409 },
      )
    }

    const raw = await createInviteToken(payload, playerId)
    return NextResponse.json({ ok: true, joinUrl: `${serverBase()}/join/${raw}` })
  } catch (err) {
    console.error('[auth/invite]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
