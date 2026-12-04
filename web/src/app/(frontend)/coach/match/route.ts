import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'

import { isStaffRole } from '@/access/roles'
import { isRealClientDate, parseIdNumber } from '@/lib/clientInput'
import {
  MAX_MATCH_LOCATION,
  MAX_MATCH_NOTE,
  MAX_MATCH_OPPONENT,
  clientTextBadInput,
  parseClientText,
} from '@/lib/clientText'
import { groupChildren } from '@/lib/groupChildren'
import { parseMatchScore, parseMatchScorers, type Scorer } from '@/lib/matches'
import { staffCanManageGroup } from '@/lib/groupScope'
import { readJsonBody } from '@/lib/requestBody'

// POST { groupId, matchDate, opponent, homeAway, location?, scoreOur?, scoreOpponent?,
//        scorers: [{ playerId, goals }], note? } → матч (дорожная карта §4, видение §3.1).
// Счёт — парой или никак: оба поля есть = сыгранный (результат), оба отсутствуют =
// будущий матч (расписание); авторы голов допустимы только со счётом.
// Информационный канал (как объявление): создаём через local API с overrideAccess,
// но #015-владение проверяем руками — тренер заводит ТОЛЬКО свои группы, а каждый
// автор гола ДОЛЖЕН принадлежать этой группе (152-ФЗ: не протащить чужого ребёнка).
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    // Персонал школы — по канону (access/roles.ts, isStaffRole): владелец сети,
    // админ филиала, тренер. Границы (чьи группы) — лестница ниже.
    if (!user || !isStaffRole(user)) return NextResponse.json({ ok: false }, { status: 401 })

    // Тело — через канон (lib/requestBody.ts). Раньше тело читалось как
    // `parsed = (await req.json()) as …`: тело `null` — ВАЛИДНЫЙ JSON, req.json()
    // его не бросает, и `const { groupId } = parsed` падал TypeError'ом → 500
    // вместо 400 «плохой ввод».
    const parsed = await readJsonBody(req)

    // Идентификатор группы — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояла проверка только «typeof number»: id 0 доходил до базы и выглядел
    // как «нет такой группы» (403), а не как «плохой ввод».
    const groupId = parseIdNumber(parsed.groupId)
    // Текст матча — по канону (lib/clientText.ts). Раньше маршрут проверял только
    // «непусто» (`typeof parsed.opponent === 'string' ? parsed.opponent.trim() : ''`),
    // и слишком длинный текст ловился валидацией Payload: 400 с ВНУТРЕННИМ
    // английским текстом — клиентский мусор выглядел как «ошибка сервера».
    // Место и заметка НЕОБЯЗАТЕЛЬНЫ: пусто — «не задано», длиннее границы — 400.
    const opponentText = parseClientText(parsed.opponent, MAX_MATCH_OPPONENT)
    const locationText = parseClientText(parsed.location, MAX_MATCH_LOCATION)
    const noteText = parseClientText(parsed.note, MAX_MATCH_NOTE)
    const matchDate = typeof parsed.matchDate === 'string' ? parsed.matchDate : ''
    const homeAway = parsed.homeAway === 'away' ? 'away' : 'home'
    for (const optional of [locationText, noteText]) {
      if (!optional.ok && optional.problem === 'too-long') {
        return NextResponse.json(clientTextBadInput(optional.problem, optional.max), { status: 400 })
      }
    }
    // Счёт парой или никак: «есть» = хоть одно поле прислано непустым.
    const hasScore = parsed.scoreOur != null || parsed.scoreOpponent != null
    // Счёт — по канону (lib/matches.ts): только число, целое, 0..999. Раньше стояло
    // `Number(parsed.scoreOur)`, и клиентский мусор молча становился счётом:
    // `""` → 0, `null` → 0 (в паре с живым числом — «счёт 0:2» из половины мусора),
    // `true` → 1, `[3]` → 3. Теперь такой ввод — 400 «плохой ввод».
    const scoreOur = hasScore ? parseMatchScore(parsed.scoreOur) : null
    const scoreOpponent = hasScore ? parseMatchScore(parsed.scoreOpponent) : null
    // Дата матча — по канону (lib/clientInput.ts): разбирается И существует как
    // календарная. Раньше стояла проверка только «Date.parse не NaN», а JS
    // разбирает «2026-02-30» (30 февраля) в 2 марта: такая дата доходила до БД, и
    // мусорный ввод выглядел как 500 «ошибка сервера», а не как 400 «плохой ввод».
    const matchDateReal = isRealClientDate(matchDate)

    if (
      groupId == null ||
      !opponentText.ok ||
      !matchDateReal ||
      (hasScore && (scoreOur == null || scoreOpponent == null))
    ) {
      return NextResponse.json(
        opponentText.ok ? { ok: false } : clientTextBadInput(opponentText.problem, opponentText.max),
        { status: 400 },
      )
    }

    // Владение — лестница lib/groupScope (живой владелец — любая; admin и демо-владелец —
    // свой филиал; тренер — свои). `if (!isOwner)` пропускал демо-владельца к живым группам.
    if (!(await staffCanManageGroup(payload, user, groupId))) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }

    // Авторы голов: только у сыгранного матча и только дети ЭТОЙ группы (иначе тихо
    // отбрасываем — не 400, чтобы гонка «ребёнка перевели» не роняла сохранение).
    // Правило разбора — общий канон (lib/matches.ts).
    const rawScorers = hasScore ? parsed.scorers : []
    let scorers: Scorer[] = []
    if (Array.isArray(rawScorers) && rawScorers.length) {
      const children = await groupChildren(payload, [groupId], { limit: 1000 })
      const validPlayerIds = new Set(children.map((c) => c.id))
      scorers = parseMatchScorers(rawScorers, validPlayerIds)
    }

    await payload.create({
      collection: 'matches',
      data: {
        group: groupId,
        matchDate,
        opponent: opponentText.value,
        homeAway,
        location: locationText.ok ? locationText.value : undefined,
        scoreOur: scoreOur ?? undefined,
        scoreOpponent: scoreOpponent ?? undefined,
        scorers,
        note: noteText.ok ? noteText.value : undefined,
      },
      // user — иначе demoGuestLimit хук не увидит демо-автора и лимит 5 не сработает (C2).
      user,
      overrideAccess: true,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[coach/match]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
