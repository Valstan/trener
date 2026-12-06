import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { createInviteAcceptToken, peekInviteToken } from '@/lib/auth/invite'
import { sendInviteAcceptEmail } from '@/lib/email/magicLinkEmail'
import { looksLikeEmail } from '@/lib/emailAddress'
import { rateLimit } from '@/lib/rateLimit'
import { readJsonBody } from '@/lib/requestBody'

// POST { token (join), email } → если join-токен валиден, шлём родителю письмо со
// ссылкой подтверждения. Ответ всегда нейтрально-одинаков (как у request-login):
// существование/валидность не раскрываем. Привязки ребёнка тут НЕ происходит —
// только после клика по письму (доказанное владение email), см. complete-login.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  // Аудит #057 (вектор a): по утёкшей join-ссылке можно было слать письма
  // подтверждения на произвольные адреса от домена школы (анти-фишинг/abuse).
  if (!rateLimit(req, { name: 'auth:accept-invite', limit: 5, windowMs: 60 * 60_000 })) {
    return NextResponse.json({ ok: true }, { status: 429 })
  }
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает как невалидный ввод.
  const body = await readJsonBody(req)
  let token = ''
  let email = ''
  if (typeof body.token === 'string') token = body.token
  if (typeof body.email === 'string') email = body.email

  const generic = NextResponse.json({ ok: true })
  // Канон «похоже на адрес» (lib/emailAddress.ts). Раньше здесь стояла встроенная
  // проверка «есть ли @»: адрес без домена и голый «@» доходили до
  // createInviteAcceptToken (строка login-tokens + письмо), а после подтверждения
  // acceptInvite заводил по нему одобренный аккаунт родителя.
  if (!token || !looksLikeEmail(email.trim().toLowerCase())) return generic

  try {
    const payload = await getPayload({ config })
    const preview = await peekInviteToken(payload, token)
    if (!preview.ok) return generic // невалидная ссылка — нейтральный ответ

    const raw = await createInviteAcceptToken(payload, token, email)
    if (raw) await sendInviteAcceptEmail(payload, email.trim().toLowerCase(), raw, preview.playerName)
  } catch (err) {
    console.error('[auth/accept-invite]', err)
    // Сбой САМОГО сервера — это не «приглашения нет»: письмо не отправлено, а
    // нейтральный ответ 200 заставил бы клиент обещать ссылку, которой не
    // будет (промт КАРМАНА #1399). Ответ 500 ничего не выдаёт про приглашение:
    // он зависит только от состояния сервера.
    return NextResponse.json({ ok: false }, { status: 500 })
  }

  return generic
}
