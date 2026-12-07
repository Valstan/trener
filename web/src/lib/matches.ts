import type { BasePayload, Payload } from 'payload'

import type { MatchView } from '@/app/(frontend)/components/MatchCard'
import { parseIdNumber } from './clientInput'
import { groupChildren } from './groupChildren'
import { relId, sameId } from './relId'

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
// ГРАНИЦЫ — числа КАНОНА, а не литералы в потребителях. Их читают:
//   • маршруты (разбор клиентского ввода);
//   • коллекция `matches` (админка и REST — второй путь записи того же счёта:
//     раньше верхней границы там не было вовсе, и через REST можно было
//     записать счёт 100000);
//   • клиентские формы (подсказка полю ввода: `max` у input'а).
//
// ЧТО НЕ МЕНЯЕТСЯ: сами диапазоны (счёт 0..999, гол 1..99), «тихое отбрасывание»
// строк, которые правилам не соответствуют (не 400 — гонка «ребёнка перевели» не
// должна ронять сохранение матча), и порядок обхода списка.
//
// ЧТО МЕНЯЕТСЯ (дефект, а не «на вкус»): форма приёма значения. Счёт и число голов
// принимаются ТОЛЬКО как число — неявного приведения JS больше нет. Клиентские формы
// шлют числа, поэтому для валидного ввода поведение прежнее.

/** Минимальный счёт матча. */
export const MIN_MATCH_SCORE = 0

/** Максимальный счёт матча — страховка от мусора в теле запроса. */
export const MAX_MATCH_SCORE = 999

/** Минимальное число голов у одного автора в одном матче. */
export const MIN_SCORER_GOALS = 1

/** Максимальное число голов у одного автора в одном матче. */
export const MAX_SCORER_GOALS = 99

/**
 * Текст отказа по счёту — СОБРАН из границ канона.
 *
 * Числа не дублируются в тексте: граница меняется в одном месте, и текст едет за
 * ней. Раньше маршрут отвечал на счёт вне диапазона безликим `{ ok: false }`, и
 * форма показывала «Не удалось сохранить. Попробуйте ещё раз.» — тренер не
 * понимал, что именно не так (счёт это или ещё что-то). Тот же класс, что в
 * /coach/payment: там сумма вне диапазона отвечает причиной («Проверьте сумму»).
 */
export const MATCH_SCORE_BAD_INPUT = `Счёт матча — от ${MIN_MATCH_SCORE} до ${MAX_MATCH_SCORE}`

/**
 * Текст отказа по числу голов одного автора — СОБРАН из границ канона (см.
 * MATCH_SCORE_BAD_INPUT).
 */
export const SCORER_GOALS_BAD_INPUT = `Голы одного игрока — от ${MIN_SCORER_GOALS} до ${MAX_SCORER_GOALS}`

/**
 * Счёт матча из клиентского ввода — только ЧИСЛО, целое,
 * MIN_MATCH_SCORE..MAX_MATCH_SCORE.
 *
 * Неявное приведение JS — источник дефекта, а не способ передать счёт:
 * `Number(null)` = 0, `Number('')` = 0, `Number(true)` = 1, `Number([3])` = 3.
 * Раньше счёт читался как `Number(parsed.scoreOur)`, и мусор молча становился
 * счётом: в `/coach/match/result` тело `{"scoreOur": null}` писало матчу 0:0 —
 * матч из расписания становился «сыгранным», а `fanOutMatchChange` слал
 * родителям пуш «появился счёт»; `{"scoreOur": true}` — счёт 1:1.
 *
 * @returns счёт либо null — «это не счёт».
 */
export const parseMatchScore = (value: unknown): number | null =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= MIN_MATCH_SCORE &&
  value <= MAX_MATCH_SCORE
    ? value
    : null

/**
 * Число голов одного автора — только ЧИСЛО, целое, MIN..MAX.
 *
 * Раньше читалось как `Number(row.goals)`: `goals: true` становилось одним голом,
 * `goals: [3]` — тремя, а `goals: "3"` проходило строкой. Тип значения в теле
 * запроса — часть контракта (как в каноне разбора клиентского ввода).
 *
 * @returns число голов либо null — «это не число голов».
 */
export const parseScorerGoals = (value: unknown): number | null =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= MIN_SCORER_GOALS &&
  value <= MAX_SCORER_GOALS
    ? value
    : null

/**
 * Правило «счёт вводится целиком»: оба поля заполнены или оба пустые.
 *
 * Половина счёта — всегда ошибка ввода: «2:–» не значит ничего, а «сыгран»
 * вычисляется из данных (оба поля заполнены = сыгранный, оба пусты =
 * предстоит, см. `isPlayed`).
 *
 * Правило живёт здесь, а не в конфиге коллекции: счёт пишется ТРЕМЯ путями
 * (маршрут /coach/match, маршрут /coach/match/result, путь записи коллекции —
 * админка Payload и REST-PATCH), и правило у них одно.
 *
 * @returns true либо текст отказа — сигнатура как у `validate` в конфиге поля.
 */
export const validateScorePair = (value: unknown, otherValue: unknown): true | string => {
  if ((value == null) !== (otherValue == null)) {
    return 'Счёт вводится целиком: заполните оба поля или оставьте оба пустыми (будущий матч).'
  }
  return true
}

/** Строка «автор гола» в том виде, как её присылает клиент. */
type ScorerInput = { playerId?: unknown; goals?: unknown }

/**
 * Автор гола в том виде, как он пишется в матч.
 *
 * Тип внутренний: наружу отдаётся `ScorersParse` (исход разбора), а сам `Scorer`
 * в проекте никто не импортирует.
 */
type Scorer = { player: number; goals: number }

/**
 * Исход разбора авторов голов.
 *
 * `bad-input` — мусорный ввод клиента (см. parseMatchScorers): ответ 400 с
 * причиной. `ok` — разобрано; при этом строка могла быть отброшена тихо (гонка
 * перевода), и это НЕ ошибка ввода.
 */
export type ScorersParse =
  | { ok: true; scorers: Scorer[] }
  | { ok: false; reason: 'bad-input' }

/**
 * Разбор авторов голов: только дети группы матча, голы — целое 1..99.
 *
 * ДВА РАЗНЫХ ОТКАЗА, а раньше они были слиты в один («строку отбросить»):
 *
 *   • МУСОРНЫЙ ВВОД (`bad-input`) — строка не разбирается как строка: id ребёнка
 *     не положительное целое, либо число голов не целое/вне 1..99. Ответ — 400
 *     «плохой ввод» С ПРИЧИНОЙ. Почему: строка с живым id ребёнка и числом
 *     голов — это запись, которую тренер хотел внести, и терять её молча
 *     нельзя. Раньше она просто исчезала: тренер видел «✓ Сохранено», а гола
 *     в матче не было — по журналу и по экрану это не отличить от «гол не
 *     записан». Тот же класс, что закрыт в промтах КАРМАНА #965/#1032/#1294:
 *     «клиентский мусор должен выглядеть как 400 «плохой ввод», а не как
 *     «получилось»» (счёт вне диапазона отвечал безликим 400, и форма
 *     показывала «Не удалось сохранить» без причины).
 *
 *   • ГОНКА (`ok`, строка отброшена тихо) — ребёнок не из группы матча. Это НЕ
 *     мусор ввода, а состояние мира: ребёнка перевели в другую группу между
 *     сбором формы и сохранением. Отбрасываем ТИХО (не 400), как было: гонка
 *     перевода не должна ронять сохранение матча.
 *
 * НЕ-объект в списке (например, `null`) — тоже отбрасывается, а не роняет
 * запрос: раньше такая строка падала в `s.playerId` и уводила весь маршрут в
 * 500, хотя правило прямо велит такие строки отбрасывать. Отличать её от
 * мусорного ввода можно: в пустой строке нет ни id ребёнка, ни числа голов —
 * терять нечего, а в строке с id и числом — есть что потерять.
 */
export const parseMatchScorers = (
  raw: unknown,
  validPlayerIds: ReadonlySet<number>,
): ScorersParse => {
  if (!Array.isArray(raw)) return { ok: true, scorers: [] }
  const out: Scorer[] = []
  for (const row of raw as (ScorerInput | null | undefined)[]) {
    if (typeof row !== 'object' || row === null) continue
    // Идентификатор ребёнка — по канону (lib/clientInput.ts). Раньше стояло
    // `Number(row.playerId)`: `true` превращался в id 1, и ребёнок №1 мог получить
    // гол, которого ему никто не забивал.
    // ФОРМА — числовая (parseIdNumber): автор гола приходит в теле JSON-запроса,
    // и тип значения здесь часть контракта (канон, lib/clientInput.ts). Раньше
    // стояла текстовая форма (parseIdParam) — она принимала «7» строкой, и
    // один и тот же класс ввода («id не того типа») в одних маршрутах давал 400,
    // а здесь — тихо отбрасывался. Теперь одинаково: 400 «плохой ввод».
    const player = parseIdNumber(row.playerId)
    if (player == null) return { ok: false, reason: 'bad-input' }
    // Число голов — по канону: только число в диапазоне. Раньше стояло
    // `Number(row.goals)`: `true` превращался в один гол, `[3]` — в три, а строка
    // «3» проходила как число.
    const goals = parseScorerGoals(row.goals)
    if (goals == null) return { ok: false, reason: 'bad-input' }
    // Ребёнок не из группы матча — гонка перевода: тихо, без 400.
    if (!validPlayerIds.has(player)) continue
    out.push({ player, goals })
  }
  return { ok: true, scorers: out }
}

// КАНОН «автор гола — ребёнок из группы матча» (ADR-0011: одно правило — одно место).
//
// Правило «кто может быть автором гола в матче группы» на ПУТИ ЗАПИСИ МАРШРУТА
// было написано в ДВУХ местах — ПОБАЙТНО ОДИНАКОВЫМ блоком:
//
//   • app/(frontend)/coach/match/route.ts — создание матча;
//   • app/(frontend)/coach/match/result/route.ts — внесение результата.
//
// Обе копии состояли из одного и того же: прочитать детей группы (канон
// «дети групп», lib/groupChildren.ts), собрать из них множество допустимых
// игроков и отдать его разбору авторов (parseMatchScorers). Правило надо было
// искать в двух файлах, а третий маршрут («переиграть матч») скопировал бы его
// снова — и забыл бы про лимит выборки или про тихое отбрасывание.
//
// ТЕПЕРЬ подготовка правила — здесь, а маршруты читают её.
//
// ЧТО НЕ МЕНЯЕТСЯ (важно): те же данные, тот же запрос, тот же лимит; для
// ВАЛИДНОГО ввода поведение прежнее. Различаются два отказа (см.
// parseMatchScorers): мусорный ввод клиента → 400 с причиной (раньше строка
// исчезала молча), гонка «ребёнка перевели» → тихо, как было (гонка перевода
// не должна ронять сохранение матча).
//
// ЛИМИТ — параметр вызывающего (как в каноне «дети групп»): предел выборки
// разный у разных мест, и канон его не навязывает. Здесь он тот же, что и был.
//
// ⚠️ Путь записи КОЛЛЕКЦИИ (админка Payload, REST-PATCH) — другая ФОРМА ответа,
// а не другое правило: там та же проверка отдаёт ОТКАЗ («Гол может забить только
// ребёнок из группы этого матча»), а не тихое отбрасывание. Форма ответа
// разная — правило одно; см. validateScorersGroup ниже.
//
// Гейт на возврат копии правила — lib/matches.gates.test.ts.

/**
 * Авторы гола для матча группы — по канону.
 *
 * @param payload служебный доступ (overrideAccess внутри find'а)
 * @param groupId группа матча
 * @param raw список строк «автор гола» из клиентского ввода
 * @param limit предел выборки детей группы — задаёт вызывающий
 */
export const parseScorersForGroup = async (
  payload: Payload,
  groupId: number,
  raw: unknown,
  { limit }: { limit?: number } = {},
): Promise<ScorersParse> => {
  // Пустой ввод — ни одного автора, и ЗАПРОСА НЕТ (как было в маршрутах:
  // проверка на массив стояла до чтения детей группы).
  if (!Array.isArray(raw) || raw.length === 0) return { ok: true, scorers: [] }
  const children = await groupChildren(payload, [groupId], { limit })
  const validPlayerIds = new Set(children.map((c) => c.id))
  return parseMatchScorers(raw, validPlayerIds)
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
    // Ребёнок без группы (или с группой, которой нет) — не может забить в матче
    // этой группы. Раньше здесь стояло `Number(playerGroup) !== groupId`, и
    // `Number(null)` = 0 сравнивалось с id группы: отсутствие группы выглядело
    // как «группа 0», а не как «группы нет».
    // Сравнение id'ов — по канону (lib/relId.ts, sameId): своя форма того же правила.
    if (playerGroup == null || !sameId(playerGroup, groupId)) {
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
