import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isDemo, isPending } from '@/access/roles'
import { buildAuthCookie } from '@/lib/auth/session'
import { buildRegistrationSubmittedMessage } from '@/lib/push/message'
import { pushToUsers } from '@/lib/push/fanout'
import { networkOwners } from '@/lib/push/owners'
import { readJsonBody } from '@/lib/requestBody'

export const POST = async (req: Request): Promise<Response> => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: req.headers })
  if (!user || !isPending(user) || user.requestedRole) return NextResponse.json({ ok: false }, { status: 403 })
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  const role = body.role
  if (role !== 'child' && role !== 'parent' && role !== 'coach') return NextResponse.json({ ok: false }, { status: 400 })
  const updated = await payload.update({ collection: 'users', id: user.id, data: { requestedRole: role, roles: ['applicant'] }, overrideAccess: true })

  // Взрослая заявка готова к рассмотрению прямо сейчас — пуш владельцам (best-effort).
  // Детская пушится позже, из fanOutRegistration при создании child-registration.
  //
  // Демо-изоляция (D-029/#166): набор владельцев сети ГЛОБАЛЬНЫЙ, и живой
  // владелец проходит мимо фильтра по адресату — поэтому отбирать надо у
  // источника (канон — lib/push/owners.ts).
  if (role !== 'child') {
    try {
      const owners = await networkOwners(payload, isDemo(user))
      const message = buildRegistrationSubmittedMessage()
      await pushToUsers(payload, owners, message, {
        context: { userId: user.id },
        errorText: '[onboarding/role] пуш владельцам не отправлен',
      })
    } catch (err) {
      payload.logger.warn({ err }, '[onboarding/role] пуш владельцам не отправлен')
    }
  }

  const response = NextResponse.json({ ok: true })
  response.headers.set('Set-Cookie', await buildAuthCookie(payload, updated))
  return response
}
