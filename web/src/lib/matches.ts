import type { BasePayload } from 'payload'

import type { MatchView } from '@/app/(frontend)/components/MatchCard'
import { parseIdParam } from './clientInput'
import { relId } from './relId'

// Минимальная форма match-дока (depth:0), которую отдаёт scoped-find на страницах.
// Счёт опционален: оба поля пустые = будущий матч (расписание, видение §3.1).
type MatchDoc = {
  id: number
  matchDate?: string | null
  opponent: string
  homeAway?: string | null
  location?: string | null
  scoreOur?: number | null
  scoreOpponent?: number | null
  group?: unknown
  scorers?: { player?: unknown; goals?: number | null }[] | null
  note?: string | null
}

// Разрешает id групп и авторов голов в имена. Имена берём overrideAccess'ом (как
// parent/announcements для имён групп): результат матча ПУБЛИЧЕН внутри группы —
// родитель видит имена детей-авторов, хотя Players.read показал бы лишь его детей.
// 152-ФЗ: тянем ТОЛЬКО имя (минимизация), depth:0.
export const resolveMatchViews = async (
  payload: BasePayload,
  docs: MatchDoc[],
): Promise<MatchView[]> => {
  const groupIds = [...new Set(docs.map((m) => relId(m.group)).filter((v): v is number => v != null))]
  const playerIds = [
    ...new Set(
      docs
        .flatMap((m) => (m.scorers ?? []).map((s) => relId(s.player)))
        .filter((v): v is number => v != null),
    ),
  ]

  const groupNameById = new Map<number, string>()
  if (groupIds.length) {
    const groups = await payload.find({
      collection: 'groups',
      where: { id: { in: groupIds } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    for (const g of groups.docs) groupNameById.set(g.id, g.name)
  }

  const playerNameById = new Map<number, string>()
  if (playerIds.length) {
    const players = await payload.find({
      collection: 'players',
      where: { id: { in: playerIds } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    for (const p of players.docs) playerNameById.set(p.id, p.name)
  }

  return docs.map((m) => ({
    id: m.id,
    matchDate: m.matchDate ?? null,
    opponent: m.opponent,
    homeAway: m.homeAway === 'away' ? 'away' : 'home',
    location: m.location ?? null,
    scoreOur: m.scoreOur ?? null,
    scoreOpponent: m.scoreOpponent ?? null,
    groupId: relId(m.group) ?? null,
    groupName: groupNameById.get(relId(m.group) ?? -1) ?? null,
    scorers: (m.scorers ?? [])
      .map((s) => ({
        name: playerNameById.get(relId(s.player) ?? -1) ?? null,
        goals: typeof s.goals === 'number' && s.goals > 0 ? s.goals : 1,
      }))
      .filter((s): s is { name: string; goals: number } => s.name != null),
    note: m.note ?? null,
  }))
}

// ─── Канон «счёт матча и авторы гола» (ADR-0011: одно правило — одно место) ───
//
// Правило было написано в ДВУХ местах — своими словами:
//   • app/(frontend)/coach/match/route.ts — создание матча;
//   • app/(frontend)/coach/match/result/route.ts — внесение результата.
//
// Копии разошлись бы при первой же правке диапазона (счёт 0..999, гол 1..99):
// правило надо было искать в двух файлах, а третий маршрут («переиграть матч»)
// мог унаследовать не тот диапазон. Теперь правило одно здесь, а маршруты его
// читают.
//
// ЧТО НЕ МЕНЯЕТСЯ: и диапазоны, и «тихое отбрасывание» строк, которые правилам
// не соответствуют (не 400 — гонка «ребёнка перевели» не должна ронять
// сохранение матча), и порядок обхода списка.

/** Максимальный счёт матча — страховка от мусора в теле запроса. */
const MAX_MATCH_SCORE = 999

/** Минимальное число голов у одного автора в одном матче. */
const MIN_SCORER_GOALS = 1

/** Максимальное число голов у одного автора в одном матче. */
const MAX_SCORER_GOALS = 99

/** Корректен ли счёт матча: целое от 0 до MAX_MATCH_SCORE. */
export const isValidMatchScore = (n: number): boolean =>
  Number.isInteger(n) && n >= 0 && n <= MAX_MATCH_SCORE

/** Строка «автор гола» в том виде, как её присылает клиент. */
type ScorerInput = { playerId?: unknown; goals?: unknown }

/** Автор гола в том виде, как он пишется в матч. */
export type Scorer = { player: number; goals: number }

/**
 * Разбор авторов голов: только дети группы матча, голы — целое 1..99.
 *
 * Строки, правилам не соответствующие, отбрасываются МОЛЧА (не 400): гонка
 * «ребёнка перевели» не должна ронять сохранение матча.
 *
 * НЕ-объект в списке (например, `null`) — тоже отбрасывается, а не роняет
 * запрос: раньше такая строка падала в `s.playerId` и уводила весь маршрут в
 * 500, хотя правило прямо велит такие строки отбрасывать.
 */
export const parseMatchScorers = (raw: unknown, validPlayerIds: ReadonlySet<number>): Scorer[] => {
  if (!Array.isArray(raw)) return []
  const out: Scorer[] = []
  for (const row of raw as (ScorerInput | null | undefined)[]) {
    if (typeof row !== 'object' || row === null) continue
    // Идентификатор ребёнка — по канону (lib/clientInput.ts). Раньше стояло
    // `Number(row.playerId)`: `true` превращался в id 1, и ребёнок №1 мог получить
    // гол, которого ему никто не забивал.
    const player = parseIdParam(row.playerId)
    if (player == null) continue
    const goals = Number(row.goals)
    if (!validPlayerIds.has(player)) continue
    if (!Number.isInteger(goals) || goals < MIN_SCORER_GOALS || goals > MAX_SCORER_GOALS) continue
    out.push({ player, goals })
  }
  return out
}

// Правило «гол может забить только ребёнок из группы этого матча» (#057, векторы b, f).
//
// ПОЧЕМУ здесь, а не в validate вложенного поля `scorers[].player`: правилу нужен
// `group` МАТЧА, а `siblingData` у поля внутри массива в payload 3.90.1 не содержит
// полей родительского объекта. Проверено на живом сиде (03.10): валидатор на вложенном
// поле получал group = null и отвергал ЛЮБУЮ запись гола — «Сначала укажите группу
// матча», то есть тренер не мог записать результат. У validate уровня массива
// `siblingData` —Sibling поля матча, и там проверка работает.
//
// Возвращает true либо текст ошибки — сигнатура как у `validate` в конфиге поля.
export const validateScorersGroup = (
  scorers: unknown,
  matchGroup: unknown,
  playerGroupById: ReadonlyMap<number, number | null>,
): true | string => {
  if (!Array.isArray(scorers) || scorers.length === 0) return true
  const groupId = relId(matchGroup)
  if (groupId == null) return 'Сначала укажите группу матча.'
  for (const row of scorers as { player?: unknown }[]) {
    const playerId = relId(row?.player)
    if (playerId == null) continue
    const playerGroup = playerGroupById.get(playerId) ?? null
    if (Number(playerGroup) !== groupId) {
      return 'Гол может забить только ребёнок из группы этого матча.'
    }
  }
  return true
}

// Сыгран = счёт заполнен целиком. Вычисляется из данных, не из флага.
const isPlayed = (m: Pick<MatchView, 'scoreOur' | 'scoreOpponent'>): boolean =>
  m.scoreOur != null && m.scoreOpponent != null

// Дележ ленты «-matchDate»: несыгранные — ближайшие сверху (разворот), сыгранные —
// свежие сверху (порядок входа). Прошедший матч без счёта остаётся в «предстоящих» —
// это напоминание тренеру внести результат, а не результат.
export const splitMatchViews = (views: MatchView[]): { upcoming: MatchView[]; played: MatchView[] } => {
  const upcoming: MatchView[] = []
  const played: MatchView[] = []
  for (const v of views) (isPlayed(v) ? played : upcoming).push(v)
  upcoming.reverse()
  return { upcoming, played }
}
