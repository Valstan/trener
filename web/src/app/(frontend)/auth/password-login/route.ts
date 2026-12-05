import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'
import { generatePayloadCookie } from 'payload/shared'

import type { Payload } from 'payload'

import type { User } from '@/payload-types'
import { homePathForUser } from '@/lib/auth/home'
import { childLoginAccountWhere } from '@/lib/childLogin'
import { isEmailIdentifier } from '@/lib/emailAddress'
import { readJsonBody } from '@/lib/requestBody'

// POST { email, password } → вход по паролю (аддитивно к magic-link/SSO). Проверку
// пароля делает payload.login (локальная стратегия, bcrypt); при успехе ставим ту же
// сессию-cookie 'payload-token', что и magic-link.
//
// Анти-enumeration: неверный email, неверный пароль и аккаунт без пароля дают ОДИН
// generic-ответ 401 `invalid` — по ответу нельзя отличить «нет такого email» от
// «пароль не тот». (В отличие от magic-link здесь скрыть факт неудачи нельзя, но факт
// существования email — скрываем.)
export const dynamic = 'force-dynamic'

// Одна попытка входа по адресу. null — отказ (неверные учётные данные либо аккаунта
// без пароля нет): это штатный отказ, а не сбой сервера, и в журнал он не идёт.
const attemptByEmail = async (
  payload: Payload,
  email: string,
  password: string,
): Promise<{ token: string; user: User } | null> => {
  try {
    const result = await payload.login({ collection: 'users', data: { email, password } })
    const { token } = result
    const user = result.user as User
    if (!user || !token) return null
    return { token, user }
  } catch {
    // ожидаемо: неверные учётные данные ИЛИ у аккаунта не задан пароль (вход
    // только по ссылке) — это штатный отказ, а не сбой сервера; в журнал ушли бы
    // неверные попытки входа.
    return null
  }
}

export const POST = async (req: Request): Promise<Response> => {
  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  let identifier = ''
  let password = ''
  if (typeof body.email === 'string') identifier = body.email.trim().toLowerCase()
  if (typeof body.password === 'string') password = body.password

  if (!identifier || !password) {
    return NextResponse.json({ ok: false }, { status: 400 })
  }

  try {
    const payload = await getPayload({ config })

    // Развилка «адрес или логин ребёнка» — канон (lib/childLogin.ts).
    //
    // 1) АДРЕС — как было: если в идентификаторе есть «@», вход идёт по адресу.
    // 2) ЛОГИН РЕБЁНКА — логины детей — свободный текст (users.login доступен
    //    владельцу), «@» в них возможен, и РАНЬШЕ такой ребёнок не мог войти
    //    вообще: развилка по «@» (isEmailIdentifier) отправляла идентификатор в
    //    адресную ветку, и до таблицы логинов он не доходил. Поэтому, если по
    //    адресу не вышло, ищем ребёнка по логину.
    //
    // Порядок сохранён: адрес проверяется ПЕРВЫМ, так что взрослый входит ровно
    // как раньше (и лишнего запроса на его вход не появляется). Запасная ветка
    // срабатывает только после неудачного входа по адресу и требует пароля
    // РЕБЁНКА ⇒ ничьи права не расширяются.
    let attempt = isEmailIdentifier(identifier)
      ? await attemptByEmail(payload, identifier, password)
      : null

    if (!attempt) {
      const child = await payload.find({
        collection: 'users',
        // Правило «логин → аккаунт ребёнка» — канон (lib/childLogin.ts).
        where: childLoginAccountWhere(identifier),
        depth: 0,
        limit: 1,
        overrideAccess: true,
      })
      const childEmail = child.docs[0]?.email ?? ''
      if (childEmail) attempt = await attemptByEmail(payload, childEmail, password)
    }

    if (!attempt) {
      return NextResponse.json({ ok: false, reason: 'invalid' }, { status: 401 })
    }

    const { token, user } = attempt
    const collection = payload.collections['users']?.config
    if (!collection?.auth) return NextResponse.json({ ok: false }, { status: 500 })

    const cookie = generatePayloadCookie({
      collectionAuthConfig: collection.auth,
      cookiePrefix: payload.config.cookiePrefix,
      token,
    })
    const res = NextResponse.json({ ok: true, redirect: homePathForUser(user) })
    res.headers.set('Set-Cookie', cookie)
    return res
  } catch (err) {
    console.error('[auth/password-login]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
