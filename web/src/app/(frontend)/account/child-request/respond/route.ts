import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isParent } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { ownChildren } from '@/lib/ownChildren'
import { dedupFill, findDuplicateChild, type ExistingChild } from '@/lib/playerDedup'
import { relId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

// Родитель подтверждает (или отклоняет) заявку на своего ребёнка.
//
// ⚠️ Бэклог-п.11: раньше здесь было безусловное `create players`. Ребёнок, уже
// заведённый импортом (или привязанный к родителю по ссылке-приглашению), получал
// ВТОРОГО ребёнка с тем же именем: один ряд с группой, второй без — и тренер видел
// в группе не того, а coverage считался по двум. Теперь сначала сверка
// (`lib/playerDedup.ts`), и только если такого ребёнка нет — создание.

const toExistingChild = (player: {
  id: number
  name?: string | null
  dateOfBirth?: string | null
  account?: unknown
  branch?: unknown
}): ExistingChild => ({
  id: player.id,
  name: player.name ?? '',
  dateOfBirth: player.dateOfBirth ?? null,
  accountId: relId(player.account),
  branchId: relId(player.branch),
})

export const POST = async (req: Request): Promise<Response> => {
  const payload = await getPayload({ config }); const { user } = await payload.auth({ headers: req.headers })
  if (!user || !isParent(user)) return NextResponse.json({ ok: false }, { status: 403 })
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
  // Раньше стояла проверка только «isInteger»: id 0 проходил и заявка не находилась
  // (404 «заявка не найдена») — клиентский мусор выглядел как «записи нет».
  // ФОРМА — числовая (parseIdNumber): тело запроса — это JSON, и тип значения
  // здесь часть контракта (канон, lib/clientInput.ts).
  const requestId = parseIdNumber(body.requestId)
  if (requestId == null || typeof body.accept !== 'boolean') return NextResponse.json({ ok: false }, { status: 400 })
  const found = await payload.find({ collection: 'child-registrations', where: { and: [{ id: { equals: requestId } }, { proposedParent: { equals: user.id } }, { status: { equals: 'parent_review' } }] }, limit: 1, depth: 0, overrideAccess: true })
  const request = found.docs[0]
  if (!request) return NextResponse.json({ ok: false }, { status: 404 })
  if (!body.accept) { await payload.update({ collection: 'child-registrations', id: request.id, data: { status: 'rejected' }, overrideAccess: true }); return NextResponse.json({ ok: true }) }

  const accountId = relId(request.account)
  // Аккаунт ребёнка мог быть удалён (FK ON DELETE SET NULL) — тогда подтверждать
  // нечего: без account нельзя ни выдать роль 'child', ни привязать ребёнка.
  // Раньше эта ветка доходила до payload.update с id: null и падала ВНУТРИ try —
  // родителю прилетал 409 без объяснения, а ребёнок оставался заведённым (без
  // аккаунта и без группы). Теперь — явный отказ до записи ребёнка.
  if (accountId == null) {
    payload.logger.error(
      { registrationId: request.id },
      '[account/child-request] у заявки нет аккаунта ребёнка — подтвердить нельзя',
    )
    return NextResponse.json({ ok: false, reason: 'no-account' }, { status: 409 })
  }
  const branchId = relId(request.branch) ?? relId(user.branch)
  const incoming = { name: request.childName, dateOfBirth: request.dateOfBirth, accountId, branchId }

  try {
    // Сверка только по детям ЭТОГО родителя (#015/152-ФЗ: чужие не читаются).
    // Правило «чьи это дети» — канон (lib/ownChildren.ts).
    const siblings = await ownChildren(payload, user.id, { limit: 100 })
    const existing = siblings.map(toExistingChild)
    const duplicate = findDuplicateChild(existing, incoming)

    if (duplicate) {
      // account уникален в схеме: если его уже держит другой ряд — не перевешиваем,
      // иначе упадёт весь запрос и родитель получит «не удалось».
      const accountTaken = existing.some((p) => p.id !== duplicate.id && accountId != null && p.accountId === accountId)
      const fill = dedupFill(duplicate, incoming, accountTaken)
      if (Object.keys(fill).length) {
        await payload.update({ collection: 'players', id: duplicate.id, data: fill, overrideAccess: true })
      }
      // Без ПДн (152-ФЗ): только id заявки и ребёнка.
      payload.logger.info(`[account/child-request] заявка ${request.id} склеена с ребёнком ${duplicate.id}`)
    } else {
      await payload.create({ collection: 'players', data: { name: request.childName, dateOfBirth: request.dateOfBirth, parent: user.id, account: accountId ?? undefined, branch: branchId ?? undefined }, overrideAccess: true })
    }

    await payload.update({ collection: 'users', id: accountId, data: { roles: ['child'], requestedRole: 'child', status: 'approved', branch: branchId ?? undefined }, overrideAccess: true })
    await payload.update({ collection: 'child-registrations', id: request.id, data: { status: 'accepted' }, overrideAccess: true })
    return NextResponse.json({ ok: true, deduplicated: Boolean(duplicate) })
  } catch (err) {
    // Причина не теряется: раньше ошибка глоталась молча (пустой catch), и по
    // журналу было не понять, почему родителю пришёл 409.
    payload.logger.error({ err, requestId }, '[account/child-request] не удалось подтвердить заявку')
    return NextResponse.json({ ok: false }, { status: 409 })
  }
}
