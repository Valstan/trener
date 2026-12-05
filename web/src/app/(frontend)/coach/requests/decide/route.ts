import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isFullOwner } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { adultApproveData, childTransition, type ChildRegStatus } from '@/lib/registrationFlow'
import { readJsonBody } from '@/lib/requestBody'

// POST — решения владельца по заявкам (инбокс /coach/requests):
//   { kind: 'adult', id, action: 'approve', branchId }  → роль из requestedRole + филиал
//   { kind: 'adult', id, action: 'reject' }             → удаление applicant-аккаунта
//   { kind: 'child', id, action: 'reject' | 'reopen' }  → переход статуса заявки
// Назначение родителя детской заявке — прежний /coach/child-requests/assign.
//
// Отклонение взрослого = удаление аккаунта: в enum users.status нет 'rejected', а
// пустой applicant без содержательной роли ничем не владеет (cleanupUserRelations
// подчистит хвосты). Человек может зарегистрироваться заново с тем же email.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    // Только ЖИВОЙ владелец: одобрение/удаление живых заявок — не демо-операция (D-029/#166).
    if (!user || !isFullOwner(user)) return NextResponse.json({ ok: false }, { status: 403 })

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает 400 «плохой ввод».
    const body = await readJsonBody(req)
    // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
    // ФОРМА — числовая (parseIdNumber): тело запроса — это JSON, и тип значения
    // здесь часть контракта (канон, lib/clientInput.ts). Текстовая форма
    // (parseIdParam) — для значений, которые могут прийти текстом: URL-параметр,
    // query, cookie.
    const id = parseIdNumber(body.id)
    const kind = body.kind
    const action = body.action
    if (id == null) return NextResponse.json({ ok: false }, { status: 400 })

    if (kind === 'adult') {
      // disableErrors: «нет такого заявителя» — null (штатный 404), а сбой базы —
      // исключение (500 + причина в журнале).
      const target = await payload.findByID({
        collection: 'users',
        id,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
      })
      const roles = Array.isArray(target?.roles) ? target!.roles : []
      const isApplicant = roles.includes('applicant') && !roles.some((r) => r !== 'applicant')
      if (!target || !isApplicant) return NextResponse.json({ ok: false }, { status: 404 })

      if (action === 'approve') {
        const branchId = parseIdNumber(body.branchId)
        const data = adultApproveData(target.requestedRole, branchId)
        if (!data) return NextResponse.json({ error: 'Выберите филиал' }, { status: 400 })
        await payload.update({ collection: 'users', id, data, overrideAccess: true })
        return NextResponse.json({ ok: true })
      }
      if (action === 'reject') {
        await payload.delete({ collection: 'users', id, overrideAccess: true })
        return NextResponse.json({ ok: true })
      }
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    if (kind === 'child') {
      if (action !== 'reject' && action !== 'reopen') return NextResponse.json({ ok: false }, { status: 400 })
      const registration = await payload.findByID({
        collection: 'child-registrations',
        id,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
      })
      if (!registration) return NextResponse.json({ ok: false }, { status: 404 })
      const next = childTransition(registration.status as ChildRegStatus, action)
      if (!next) return NextResponse.json({ ok: false }, { status: 409 })
      await payload.update({
        collection: 'child-registrations',
        id,
        // reopen снимает назначенного родителя — владелец назначит заново.
        data: { status: next, ...(action === 'reopen' ? { proposedParent: null, branch: null } : {}) },
        overrideAccess: true,
      })
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ ok: false }, { status: 400 })
  } catch (err) {
    console.error('[coach/requests/decide]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
