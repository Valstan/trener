import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { createLoginToken } from '@/lib/auth/magicLink'
import { sendLoginEmail } from '@/lib/email/magicLinkEmail'
import { looksLikeEmail } from '@/lib/emailAddress'
import { rateLimit } from '@/lib/rateLimit'

// POST { email } → если такой пользователь существует, отправляем письмо со ссылкой
// входа. Ответ ВСЕГДА одинаковый (ok), независимо от существования email — иначе по
// ответу можно перебирать зарегистрированные адреса (enumeration).
//
// Лимит частоты (аудит #057, вектор a): без него эндпоинт превращает SMTP-relay школы
// в relay для произвольных адресов. Ограничение стоит ДО проверки существования адреса,
// чтобы стоило одинаково и не выдавало себя числом ответов.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  if (!rateLimit(req, { name: 'auth:request-login', limit: 5, windowMs: 15 * 60_000 })) {
    return NextResponse.json({ ok: true }, { status: 429 })
  }

  let email = ''
  try {
    const body = (await req.json()) as { email?: unknown }
    if (typeof body?.email === 'string') email = body.email
  } catch {
    // некорректное тело — отдадим тот же generic-ответ ниже
  }

  const generic = NextResponse.json({ ok: true })
  // Канон «похоже на адрес» (lib/emailAddress.ts). Раньше здесь стояла встроенная
  // проверка «есть ли @» — она принимала адрес без домена и голый «@»; в БД уходила
  // строка login-tokens, письмо — в очередь отправки. Ответ по-прежнему ВСЕГДА
  // одинаковый (generic): проверка адреса не должна выдавать себя числом ответов.
  if (!looksLikeEmail(email.trim().toLowerCase())) return generic

  try {
    const payload = await getPayload({ config })
    const raw = await createLoginToken(payload, email)
    if (raw) await sendLoginEmail(payload, email.trim().toLowerCase(), raw)
  } catch (err) {
    console.error('[auth/request-login]', err)
  }

  return generic
}
