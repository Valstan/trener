import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isStaffRole } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { MATCH_SCORE_BAD_INPUT, SCORER_GOALS_BAD_INPUT, parseMatchScore, parseScorersForGroup } from '@/lib/matches'
import { staffCanManageGroup } from '@/lib/groupScope'
import { relId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

// POST { matchId, scoreOur, scoreOpponent, scorers: [{ playerId, goals }] } → внести
// результат существующего матча (обычно будущего из расписания, п.10 аудита; повторный
// вызов перезаписывает счёт — правка опечатки). Владение как в POST /coach/match:
// тренер — только матчи СВОИХ групп, авторы голов — только дети группы матча (152-ФЗ).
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
    // его не бросает, и `const { matchId } = parsed` падал TypeError'ом → 500
    // вместо 400 «плохой ввод».
    const parsed = await readJsonBody(req)

    // Идентификатор матча — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояла проверка только «typeof number»: id 0 доходил до базы и выглядел
    // как «нет такого матча» (404), а не как «плохой ввод».
    const matchId = parseIdNumber(parsed.matchId)
    // Счёт — по канону (lib/matches.ts): только число, целое, 0..999. Раньше стояло
    // `Number(parsed.scoreOur)`, и клиентский мусор молча становился счётом:
    // `null` → 0 (матч из расписания получал 0:0 и становился «сыгранным», а
    // родителям уходил пуш «появился счёт»), `""` → 0, `true` → 1, `[3]` → 3.
    // Теперь такой ввод — 400 «плохой ввод».
    const scoreOur = parseMatchScore(parsed.scoreOur)
    const scoreOpponent = parseMatchScore(parsed.scoreOpponent)
    // Правило «счёт корректен» — общий канон (lib/matches.ts).
    if (matchId == null) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    // Счёт вне диапазона — 400 С ПРИЧИНОЙ (текст собран из границ канона).
    // Раньше ответ был безликий, и форма показывала «Не удалось сохранить.»
    // без указания, что именно не так.
    if (scoreOur == null || scoreOpponent == null) {
      return NextResponse.json({ ok: false, error: MATCH_SCORE_BAD_INPUT }, { status: 400 })
    }

    const match = await payload.findByID({
      collection: 'matches',
      id: matchId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    const groupId = match ? relId(match.group) : null
    if (groupId == null) return NextResponse.json({ ok: false }, { status: 404 })

    // Владение — лестница lib/groupScope (живой владелец — любая; admin и демо-владелец —
    // свой филиал; тренер — свои). `if (!isOwner)` пропускал демо-владельца к живым матчам.
    if (!(await staffCanManageGroup(payload, user, groupId))) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }

    // Авторы голов: только дети группы матча. Ребёнок не из группы — гонка
    // перевода: тихо (как в /coach/match). Мусорный ввод (id не число, голов не
    // число/вне диапазона) — 400 с причиной: раньше строка исчезала молча, тренер
    // видел «✓ Сохранено», а гола в матче не было.
    // Правило — общий канон (lib/matches.ts, parseScorersForGroup); раньше его
    // подготовка стояла здесь своей копией, побайтно совпадавшей с копией в
    // /coach/match.
    const scorersParsed = await parseScorersForGroup(payload, groupId, parsed.scorers, { limit: 1000 })
    if (!scorersParsed.ok) {
      return NextResponse.json({ ok: false, error: SCORER_GOALS_BAD_INPUT }, { status: 400 })
    }
    const scorers = scorersParsed.scorers

    await payload.update({
      collection: 'matches',
      id: matchId,
      data: { scoreOur, scoreOpponent, scorers },
      overrideAccess: true,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[coach/match/result]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
