import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isPending } from '@/access/roles'
import { parseDateParam } from '@/lib/clientInput'
import {
  MAX_CHILD_NAME,
  MAX_PARENT_NAME,
  clientTextBadInput,
  parseClientText,
} from '@/lib/clientText'
import { readJsonBody } from '@/lib/requestBody'

export const POST = async (req: Request): Promise<Response> => {
  const payload = await getPayload({ config }); const { user } = await payload.auth({ headers: req.headers })
  if (!user || !isPending(user) || user.requestedRole !== 'child') return NextResponse.json({ ok: false }, { status: 403 })
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  // Имена — по канону (lib/clientText.ts). Раньше здесь стояло
  // `body.childName.trim().slice(0, 120)`: ТИХОЕ усечение — родителю показывали
  // обрезанное имя ребёнка, и он этого не замечал.
  const childNameText = parseClientText(body.childName, MAX_CHILD_NAME)
  if (!childNameText.ok) {
    return NextResponse.json(clientTextBadInput(childNameText.problem, childNameText.max), { status: 400 })
  }
  const parentNameText = parseClientText(body.parentName, MAX_PARENT_NAME)
  if (!parentNameText.ok) {
    return NextResponse.json(clientTextBadInput(parentNameText.problem, parentNameText.max), { status: 400 })
  }
  const childName = childNameText.value
  const parentName = parentNameText.value
  // Дата рождения — по канону (lib/clientInput.ts): строгая форма «YYYY-MM-DD» И
  // календарная реальность. Раньше стоял только regex формы, а «2026-02-30» (30
  // февраля) проходил: Payload такую дату не отвергает, и маршрут отвечал 409
  // «конфликт» вместо 400 «плохой ввод».
  const dateOfBirth = parseDateParam(body.dateOfBirth)
  if (!dateOfBirth) return NextResponse.json({ ok: false }, { status: 400 })
  try {
    // Повторная подача после отклонения: account unique — отклонённую запись
    // обновляем (новые данные, снова owner_review), а не плодим вторую.
    const existing = await payload.find({ collection: 'child-registrations', where: { account: { equals: user.id } }, limit: 1, depth: 0, pagination: false, overrideAccess: true })
    const prev = existing.docs[0]
    if (prev && prev.status !== 'rejected') return NextResponse.json({ ok: false }, { status: 409 })
    if (prev) {
      await payload.update({ collection: 'child-registrations', id: prev.id, data: { childName, parentName, dateOfBirth, status: 'owner_review', proposedParent: null, branch: null }, overrideAccess: true })
    } else {
      await payload.create({ collection: 'child-registrations', data: { account: user.id, childName, parentName, dateOfBirth, status: 'owner_review' }, overrideAccess: true })
    }
    await payload.update({ collection: 'users', id: user.id, data: { name: childName }, overrideAccess: true })
    return NextResponse.json({ ok: true })
  } catch (err) {
    // Причина не теряется: раньше ошибка гасилась молча (пустой catch), и по
    // журналу было не понять, почему родителю пришёл 409.
    payload.logger.error({ err }, '[onboarding/child/submit] заявка ребёнка не сохранена')
    return NextResponse.json({ ok: false }, { status: 409 })
  }
}
