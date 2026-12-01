import type { Payload } from 'payload'

import { relId } from '@/lib/relId'

import { generateRawToken, hashToken } from './tokens'

// Срок жизни magic-link. Коротко (30 мин) — узкое окно для перехвата/повтора.
export const LOGIN_TOKEN_TTL_MINUTES = 30

// Создаёт одноразовый login-токен для СУЩЕСТВУЮЩЕГО пользователя и возвращает сырой
// токен (для ссылки). Если пользователя с таким email нет — возвращает null, но
// наружу это не раскрывается (защита от перебора существующих email).
export const createLoginToken = async (
  payload: Payload,
  email: string,
): Promise<string | null> => {
  const normalizedEmail = email.trim().toLowerCase()
  if (!normalizedEmail) return null

  const users = await payload.find({
    collection: 'users',
    where: { email: { equals: normalizedEmail } },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const user = users.docs[0]
  // Демо-юзеру письмо не отправляем (D-029/#133: витринный аккаунт не должен
  // рассылать реальную почту), но ответ вызывающей стороне НЕ отличаем от
  // «пользователь не найден» — иначе по факту отправки можно перебирать демо-email.
  if (!user || user.demo) return null

  const raw = generateRawToken()
  const expiresAt = new Date(Date.now() + LOGIN_TOKEN_TTL_MINUTES * 60_000).toISOString()

  await payload.create({
    collection: 'login-tokens',
    data: {
      tokenHash: hashToken(raw),
      purpose: 'login',
      email: normalizedEmail,
      user: user.id,
      expiresAt,
    },
    overrideAccess: true,
  })

  return raw
}

// Находит валидный (неиспользованный, непросроченный) login-токен по сырому значению —
// БЕЗ мутации. Для verify-страницы: решить, показывать кнопку входа или ошибку.
export const peekLoginToken = async (payload: Payload, rawToken: string): Promise<boolean> => {
  if (!rawToken) return false
  const found = await payload.find({
    collection: 'login-tokens',
    where: {
      and: [{ tokenHash: { equals: hashToken(rawToken) } }, { usedAt: { exists: false } }],
    },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const tok = found.docs[0]
  if (!tok) return false
  return new Date(tok.expiresAt).getTime() >= Date.now()
}

export type ConsumeResult =
  | { ok: true; kind: 'login'; userId: number | string }
  | { ok: true; kind: 'invite'; email: string; playerId: number | string }
  | { ok: false }

export type TokenShape = { player?: unknown; user?: unknown; email?: unknown; expiresAt: string }
export type TokenClass =
  | { kind: 'login'; userId: number | string }
  | { kind: 'invite'; email: string; playerId: number | string }
  | { kind: 'invalid' }

// Чистый security-гейт классификации токена (без БД — потому тестируем юнитом):
//   • invite — player И непустой email (доказанный адрес родителя).
//   • login  — задан user.
//   • invalid— просрочен ИЛИ join-токен (player без email): прямой POST join-ссылки
//              в complete НЕ должен логинить/создавать аккаунт на пустой email.
export const classifyToken = (tok: TokenShape, now: number): TokenClass => {
  if (new Date(tok.expiresAt).getTime() < now) return { kind: 'invalid' }
  const playerId = relId(tok.player)
  const userId = relId(tok.user)
  const email = typeof tok.email === 'string' ? tok.email.trim() : ''
  if (playerId !== null && email !== '') return { kind: 'invite', email, playerId }
  if (userId !== null) return { kind: 'login', userId }
  return { kind: 'invalid' }
}

// Захват одноразового токена: пометить usedAt ТОЛЬКО если он ещё не погашен.
//
// ГОНКА (исправлено). Консьюм был «найди-и-обнови»: сначала find по
// (tokenHash, usedAt IS NULL), потом update по id. Это ДВЕ операции, и между ними
// токен успевает погасить кто-то ещё. Два параллельных POST /auth/complete-login
// с одной ссылки (двойной клик по кнопке входа, две вкладки, «ссылка открылась
// дважды») оба находили токен неиспользованным, оба его гасили и оба выдавали
// сессию — одноразовый токен сработал дважды. Для login это две сессии одного
// аккаунта (ссылка из письма перестаёт быть «одной ссылкой»); для invite —
// второй родитель успевал пройти онбординг по уже погашенной ссылке.
//
// Теперь захват АТОМАРНЫЙ: сама запись несёт условие «usedAt ещё пуст» —
// UPDATE ... WHERE used_at IS NULL RETURNING *. Postgres применяет её к строке
// ровно один раз: выиграл один, второй получил 0 строк и отказ.
//
// Почему адаптерный API, а не публичный payload.update: публичный bulk-update
// устроен как «найти по where → обновить каждый найденный документ по id», то
// есть условие относится к ПОИСКУ, а не к записи, и две параллельные заявки
// проходят его обе. Атомарное условие (options.atomic) есть только у адаптера.
//
// Что важно для выбора поля: `usedAt` — обычная дата в основной таблице
// коллекции. Связь (relationship) в атомарном пути НЕ пишется (она живёт в
// таблице *_rels), поэтому таким способом можно гасить только плоские поля.
const claimToken = async (payload: Payload, tokenId: number | string): Promise<boolean> => {
  const now = new Date().toISOString()
  const claimed: unknown = await payload.db.updateOne({
    collection: 'login-tokens',
    where: { and: [{ id: { equals: tokenId } }, { usedAt: { exists: false } }] },
    // updatedAt — тоже: публичный update ставил его сам, а адаптерная запись
    // обходит слой Payload и оставила бы метку времени прежней.
    data: { usedAt: now, updatedAt: now },
    options: { atomic: true },
  })
  return Boolean(claimed)
}

// АВТОРИТЕТНЫЙ консьюм magic-link-токена. Находит валидный токен, определяет его тип
// и помечает использованным (single-use) — но ТОЛЬКО если токен действительно
// консьюмабелен (login или invite-accept), чтобы зонд join-ссылкой её не сжигал.
//
//   • login        — token.user задан → вход существующего пользователя.
//   • invite-accept— token.player И непустой token.email → онбординг родителя
//                    (создать/найти аккаунт по доказанному email + привязать ребёнка).
//
// Join-токен (player задан, email пуст) сюда не попадает как валидный: он лишь
// peek'ается на /join и гасится в acceptInvite. Прямой POST join-токена в complete
// даёт { ok:false } и НЕ гасит токен (см. порядок ниже).
export const consumeLoginToken = async (
  payload: Payload,
  rawToken: string,
): Promise<ConsumeResult> => {
  if (!rawToken) return { ok: false }

  const found = await payload.find({
    collection: 'login-tokens',
    where: {
      and: [{ tokenHash: { equals: hashToken(rawToken) } }, { usedAt: { exists: false } }],
    },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  const tok = found.docs[0]
  if (!tok) return { ok: false }

  // Классифицируем ДО гашения — невалидный/join-токен не помечаем использованным
  // (иначе зонд join-ссылкой её сжёг бы).
  const cls = classifyToken(tok, Date.now())
  if (cls.kind === 'invalid') return { ok: false }

  // Захват: погасить ТОЛЬКО если ещё не погашен. Проиграл — токен уже израсходован
  // параллельным запросом, отдаём отказ (как при последовательном повторе).
  const claimed = await claimToken(payload, tok.id)
  if (!claimed) return { ok: false }

  return cls.kind === 'invite'
    ? { ok: true, kind: 'invite', email: cls.email, playerId: cls.playerId }
    : { ok: true, kind: 'login', userId: cls.userId }
}
