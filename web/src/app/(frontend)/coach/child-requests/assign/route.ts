import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isFullOwner, isParent } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { relId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

export const POST = async (req: Request): Promise<Response> => {
  const payload = await getPayload({ config }); const { user } = await payload.auth({ headers: req.headers })
  // Только ЖИВОЙ владелец: назначение живого родителя живой заявке — не демо (D-029/#166).
  if (!user || !isFullOwner(user)) return NextResponse.json({ ok: false }, { status: 403 })
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  // Идентификаторы — по канону (lib/clientInput.ts): положительное целое.
  // ФОРМА — числовая (parseIdNumber): тело запроса — это JSON, и тип значения
  // здесь часть контракта (канон, lib/clientInput.ts).
  const requestId = parseIdNumber(body.requestId); const parentId = parseIdNumber(body.parentId)
  if (requestId == null || parentId == null) return NextResponse.json({ ok: false }, { status: 400 })
  try {
    // disableErrors: «нет такой заявки/родителя» — это null, а не исключение.
    // Раньше оба случая (нет записи И сбой базы) давали один и тот же 404, и по
    // журналу нельзя было отличить «не наш id» от «упала база».
    const [parent, registration] = await Promise.all([
      payload.findByID({ collection: 'users', id: parentId, depth: 0, overrideAccess: true, disableErrors: true }),
      payload.findByID({ collection: 'child-registrations', id: requestId, depth: 0, overrideAccess: true, disableErrors: true }),
    ])
    if (!parent || !registration) return NextResponse.json({ ok: false }, { status: 404 })
    if (!isParent(parent) || parent.status !== 'approved') return NextResponse.json({ ok: false }, { status: 400 })
    if (registration.status !== 'owner_review') return NextResponse.json({ ok: false }, { status: 409 })
    const branchId = relId(parent.branch)
    if (!branchId) return NextResponse.json({ error: 'Сначала назначьте родителю филиал' }, { status: 400 })
    await payload.update({ collection: 'child-registrations', id: requestId, data: { proposedParent: parent.id, branch: branchId, status: 'parent_review' }, overrideAccess: true })
    return NextResponse.json({ ok: true })
  } catch (err) {
    // Причина не теряется: раньше ошибка гасилась молча и уходила в 404 —
    // сбой базы выглядел как «заявка не найдена», и по журналу это было не видно.
    payload.logger.error({ err, requestId, parentId }, '[coach/child-requests/assign] назначить родителя не удалось')
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
