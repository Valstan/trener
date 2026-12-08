import type { Payload } from 'payload'

import { looksLikeEmail } from '@/lib/emailAddress'
import { readByIdOrNull } from '@/lib/dbRead'
import { resolvePlayerBranch } from '@/lib/playerBranch'
import { relId, sameId } from '@/lib/relId'
import { relObject } from '@/lib/relObject'

import { applicantUpgrade } from './applicantUpgrade'
import { generateRawToken, hashToken } from './tokens'

// Invite-ссылка (join) живёт дольше login'а — тренер выдаёт её заранее. 14 дней.
// Экспорт — для текста письма массового импорта (sendPlayerJoinEmail).
export const INVITE_TOKEN_TTL_DAYS = 14
// Письмо-подтверждение привязки — короткое окно, как у обычного входа.
export const INVITE_ACCEPT_TTL_MINUTES = 30

// Тренер/админ генерит join-токен под конкретного ребёнка. purpose 'invite', email
// пуст (родитель ещё неизвестен), player задан. Возвращает сырой токен для /join/<token>.
export const createInviteToken = async (
  payload: Payload,
  playerId: number | string,
): Promise<string> => {
  const raw = generateRawToken()
  const expiresAt = new Date(Date.now() + INVITE_TOKEN_TTL_DAYS * 24 * 60 * 60_000).toISOString()
  await payload.create({
    collection: 'login-tokens',
    data: {
      tokenHash: hashToken(raw),
      purpose: 'invite',
      email: '',
      // Postgres-id ребёнка — number; relId/JSON допускают string, поэтому каст.
      player: playerId as number,
      expiresAt,
    },
    overrideAccess: true,
  })
  return raw
}

export type InvitePreview =
  | { ok: true; playerId: number | string; playerName: string; groupName: string | null }
  | { ok: false }

// Для страницы /join: валиден ли join-токен и какого ребёнка/группу показать.
// Без мутации (гашение — в acceptInvite после доказанного email).
export const peekInviteToken = async (
  payload: Payload,
  rawToken: string,
): Promise<InvitePreview> => {
  if (!rawToken) return { ok: false }
  const found = await payload.find({
    collection: 'login-tokens',
    where: {
      and: [
        { tokenHash: { equals: hashToken(rawToken) } },
        { purpose: { equals: 'invite' } },
        { usedAt: { exists: false } },
      ],
    },
    limit: 1,
    depth: 1,
    pagination: false,
    overrideAccess: true,
  })
  const tok = found.docs[0]
  if (!tok) return { ok: false }
  if (new Date(tok.expiresAt).getTime() < Date.now()) return { ok: false }

  const playerId = relId(tok.player)
  if (playerId === null) return { ok: false }

  // Заполненная связь — по канону (lib/relObject.ts): раньше здесь стоял свой
  // разбор `typeof tok.player === 'object' && tok.player !== null`.
  const player =
    relObject<{ id: number; name?: string; group?: unknown }>(tok.player) ??
    // Сбой базы — НЕ «приглашение недействительно»: причина в журнале (канон
    // lib/dbRead.ts). Раньше `.catch(() => null)` делал оба случая одинаковыми —
    // родителю показывали отказ по ссылке, а по журналу было не видно, что
    // упала база.
    (await readByIdOrNull<{ id: number; name?: string; group?: unknown }>(
      payload,
      { collection: 'players', id: playerId, depth: 1 },
      {
        context: { playerId },
        errorText: '[invite] ребёнок не прочитан — приглашение выглядит недействительным',
      },
    ))
  if (!player) return { ok: false }

  const groupName = relObject<{ name?: string }>((player as { group?: unknown }).group)?.name ?? null

  return {
    ok: true,
    playerId,
    playerName: (player as { name?: string }).name ?? 'ребёнок',
    groupName,
  }
}

// Родитель ввёл email на /join — выписываем ОДНОРАЗОВЫЙ accept-токен (purpose 'invite',
// player + email заданы), который уйдёт письмом. Join-токен пока НЕ гасим (родитель
// мог опечататься в email и переоткрыть /join). Возвращает сырой accept-токен.
// null — если join-токен невалиден.
export const createInviteAcceptToken = async (
  payload: Payload,
  joinRawToken: string,
  email: string,
): Promise<string | null> => {
  const normalizedEmail = email.trim().toLowerCase()
  // Канон «похоже на адрес» (lib/emailAddress.ts) — раньше здесь стояла встроенная
  // проверка «есть ли @», она пропускала адрес без домена и голый «@»: в БД уходила
  // строка login-tokens, письмо уходило в очередь отправки, а после подтверждения
  // acceptInvite заводил одобренный аккаунт родителя на несуществующий ящик.
  if (!looksLikeEmail(normalizedEmail)) return null

  const preview = await peekInviteToken(payload, joinRawToken)
  if (!preview.ok) return null

  const raw = generateRawToken()
  const expiresAt = new Date(Date.now() + INVITE_ACCEPT_TTL_MINUTES * 60_000).toISOString()
  await payload.create({
    collection: 'login-tokens',
    data: {
      tokenHash: hashToken(raw),
      purpose: 'invite',
      email: normalizedEmail,
      player: preview.playerId as number,
      expiresAt,
    },
    overrideAccess: true,
  })
  return raw
}

export type AcceptResult =
  | { ok: true; userId: number | string }
  | { ok: false; reason: 'claimed' | 'error' }

// Доукомплектование профиля родителя после привязки ребёнка. Две дыры, которые
// это закрывает (аудит 09.08):
//   • branch: acceptInvite создавал родителя БЕЗ филиала → /onboarding/consent при
//     branch == null уходил редиректом, и согласие 152-ФЗ не записывалось НИКОГДА
//     на основном invite-пути. Филиал берём из группы ребёнка (fallback — player.branch).
//   • застрявший applicant: саморег, которого потом пригласили, оставался
//     applicant/pending и залипал на /pending (см. applicantUpgrade).
// Best-effort: сбой доукомплектования не рушит уже сделанную привязку.
const completeParentProfile = async (
  payload: Payload,
  userId: number | string,
  player: { group?: unknown; branch?: unknown },
): Promise<void> => {
  try {
    const user = await payload.findByID({ collection: 'users', id: userId, depth: 0, overrideAccess: true })
    if (!user) return
    const data: Record<string, unknown> = {}

    const upgraded = applicantUpgrade(user.roles, 'parent')
    if (upgraded) {
      data.roles = upgraded
      data.status = 'approved' // инвайт тренера = подтверждение участия (M5)
    }

    if (relId(user.branch) == null) {
      // Филиал ребёнка — по общему правилу (lib/playerBranch.ts): филиал ЕГО группы,
      // иначе собственный филиал ребёнка.
      const { branchId } = await resolvePlayerBranch(payload, player)
      if (branchId != null) data.branch = branchId
    }

    if (Object.keys(data).length) {
      await payload.update({ collection: 'users', id: userId, data, overrideAccess: true })
    }
  } catch (err) {
    payload.logger.warn({ err, userId }, '[invite] completeParentProfile failed')
  }
}

// Привязка ребёнка к КОНКРЕТНОМУ аккаунту (личность уже доказана: email-токеном
// либо живой сессией — VK/magic-link). Защита 152-ФЗ-привязки:
//   • привязка ТОЛЬКО если у ребёнка ещё нет родителя (idempotent, без перепривязки);
//   • если ребёнок уже привязан к ДРУГОМУ аккаунту — отказ 'claimed' (анти-перехват).
// После успешной привязки гасим открытые invite-токены этого ребёнка (join-ссылка
// больше не действует).
export const linkPlayerToUser = async (
  payload: Payload,
  userId: number | string,
  playerId: number | string,
): Promise<AcceptResult> => {
  const player = await readByIdOrNull<{ id: number; parent?: unknown; group?: unknown; branch?: unknown }>(
    payload,
    { collection: 'players', id: playerId },
    {
      context: { playerId, userId },
      errorText: '[invite] ребёнок не прочитан — привязка не выполнена',
    },
  )
  if (!player) return { ok: false, reason: 'error' }

  // Обе стороны — ЧИСЛА: relId приводит и id ребёнка, и id аккаунта к общему виду.
  // Раньше здесь стояла ЛОКАЛЬНАЯ копия разбора id, возвращавшая `number|string`
  // (строку к числу не приводила), и сравнение шло как `currentParent !== userId` —
  // «число против строки». Пока id'ы приходят числами (Postgres), расхождение латентно;
  // но id, пришедший строкой (другое хранилище, ручной вызов API), давал ложный отказ
  // 'claimed' → родителю с уже привязанным ребёнком показывали «ребёнок привязан к
  // другому аккаунту» (409), и привязка не проходила. Теперь обе стороны нормализованы.
  const currentParent = relId((player as { parent?: unknown }).parent)
  const targetParent = relId(userId)
  // «у ребёнка уже есть родитель, и это НЕ я» — по канону сравнения id'ов
  // (lib/relId.ts, sameId). Раньше стояло `currentParent !== targetParent` —
  // своя форма того же правила (сравнение приведённых к числу id'ов мимо канона).
  if (currentParent !== null && !sameId(currentParent, targetParent)) {
    return { ok: false, reason: 'claimed' }
  }
  if (currentParent === null) {
    await payload.update({
      collection: 'players',
      id: playerId,
      data: { parent: (targetParent ?? userId) as number },
      overrideAccess: true,
    })
  }

  // Филиал/роль родителя — доукомплектовать (см. completeParentProfile).
  await completeParentProfile(payload, userId, player as { group?: unknown; branch?: unknown })

  // Гасим открытые invite-токены этого ребёнка (включая исходную join-ссылку).
  const open = await payload.find({
    collection: 'login-tokens',
    where: {
      and: [{ player: { equals: playerId } }, { purpose: { equals: 'invite' } }, { usedAt: { exists: false } }],
    },
    limit: 100,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  for (const t of open.docs) {
    await payload.update({
      collection: 'login-tokens',
      id: t.id,
      data: { usedAt: new Date().toISOString() },
      overrideAccess: true,
    })
  }

  return { ok: true, userId }
}

// Доказанное владение email (accept-токен сконсьюмлен) → создаём/находим аккаунт
// родителя и привязываем ребёнка (linkPlayerToUser).
export const acceptInvite = async (
  payload: Payload,
  email: string,
  playerId: number | string,
): Promise<AcceptResult> => {
  const normalizedEmail = email.trim().toLowerCase()
  if (!normalizedEmail) return { ok: false, reason: 'error' }

  const existing = await payload.find({
    collection: 'users',
    where: { email: { equals: normalizedEmail } },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  let user = existing.docs[0]
  if (!user) {
    // Локальная стратегия включена → password обязателен. Ставим случайный: родитель
    // его не знает и не использует (вход только по magic-link).
    user = await payload.create({
      collection: 'users',
      // Инвайт тренера = подтверждение участия (M5): сразу approved.
      data: {
        email: normalizedEmail,
        password: generateRawToken(),
        roles: ['parent'],
        status: 'approved',
      },
      overrideAccess: true,
    })
  }

  return linkPlayerToUser(payload, user.id, playerId)
}
