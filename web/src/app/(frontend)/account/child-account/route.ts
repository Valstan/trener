import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isParent } from '@/access/roles'
import { parseDateParam, parseIdNumber } from '@/lib/clientInput'
import { MAX_PLAYER_NAME, clientTextBadInput, parseClientText } from '@/lib/clientText'
import { childLoginEmail, parseChildLogin } from '@/lib/childLogin'
import { ownChildrenWhere } from '@/lib/ownChildren'
import { relId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

export const POST = async (req: Request): Promise<Response> => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user || !isParent(user)) return NextResponse.json({ ok: false }, { status: 403 })

  // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
  // объект, и маршрут сам отвечает 400 «плохой ввод».
  const body = await readJsonBody(req)
  // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
  // Раньше стояла проверка только «isInteger»: id 0 проходил и ребёнок не находился
  // (404 «нет такого ребёнка»), а `true` превращался в id 1 — клиентский мусор
  // выглядел как «записи нет». ФОРМА — числовая (parseIdNumber): тело запроса —
  // это JSON, и тип значения здесь часть контракта (канон, lib/clientInput.ts).
  const playerId = parseIdNumber(body.playerId)
  // Имя ребёнка — по канону (lib/clientText.ts). Раньше маршрут проверял только
  // «непусто», и имя длиннее границы поля players.name роняло ВСЮ запись:
  // payload.update бросал валидацию поля, и маршрут отвечал 409 — родитель видел
  // «не получилось», хотя дело было в длине имени.
  const nameText = parseClientText(body.name, MAX_PLAYER_NAME)
  // Логин — по канону (lib/childLogin.ts): форма и строчные. Раньше здесь стояла
  // СВОЯ копия правила — regex `/^[a-z0-9._-]{3,32}$/` и `trim().toLowerCase()`
  // прямо в маршруте, а чтение при входе (auth/password-login) считало логин
  // по-своему.
  const loginParsed = parseChildLogin(body.login)
  const password = typeof body.password === 'string' ? body.password : ''
  // Дата рождения — по канону (lib/clientInput.ts): строгая форма «YYYY-MM-DD» И
  // календарная реальность. Раньше стоял только regex формы, а «2026-02-30» (30
  // февраля) проходил и доходил до БД: Payload такую дату не отвергает.
  const dateOfBirth = parseDateParam(body.dateOfBirth)
  if (playerId == null || !nameText.ok || !loginParsed.ok || password.length < 8 || !dateOfBirth) {
    return NextResponse.json(
      nameText.ok ? { ok: false } : clientTextBadInput(nameText.problem, nameText.max),
      { status: 400 },
    )
  }
  const name = nameText.value
  const login = loginParsed.login

  const owned = await payload.find({
    collection: 'players',
    // Правило «чьи это дети» — канон (lib/ownChildren.ts): «это МОЙ ребёнок».
    where: { and: [ownChildrenWhere(user.id), { id: { equals: playerId } }] },
    depth: 0,
    limit: 1,
    overrideAccess: true,
  })
  const player = owned.docs[0]
  if (!player) return NextResponse.json({ ok: false }, { status: 404 })

  try {
    const accountId = relId(player.account)
    // branch аккаунта НЕ трогаем: update с branch:null затирал филиал ребёнку,
    // пришедшему саморегистрацией (его выставил respond-маршрут подтверждения).
    // Адрес аккаунта ребёнка — синтетический, производится от логина (канон
    // lib/childLogin.ts). При СОЗДАНИИ его надо задать сразу: адрес у auth
    // обязательный, и без него ребёнку нечем входить. При ПРАВКЕ адрес не
    // трогаем — его держит канон (hooks/childLoginOnWrite.ts): он обновит
    // синтетический адрес под новый логин и не тронет настоящий, если владелец
    // задал его сам.
    const account = accountId
      ? await payload.update({ collection: 'users', id: accountId, data: { name, login, password, roles: ['child'], status: 'approved' }, overrideAccess: true })
      : await payload.create({ collection: 'users', data: { name, login, password, email: childLoginEmail(login), roles: ['child'], status: 'approved' }, overrideAccess: true })

    await payload.update({ collection: 'players', id: player.id, data: { name, dateOfBirth, account: account.id }, overrideAccess: true })
    return NextResponse.json({ ok: true })
  } catch (err) {
    payload.logger.warn({ err, parentId: user.id, playerId }, '[child-account] create/update failed')
    return NextResponse.json({ ok: false }, { status: 409 })
  }
}
