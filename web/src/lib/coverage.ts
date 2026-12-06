import type { Payload } from 'payload'

import type { Player, TrainingSession, User } from '@/payload-types'
import { staffScope } from '@/access/roles'
import { groupChildren } from '@/lib/groupChildren'
import { scopeHasGroup } from '@/lib/groupScope'
import { relId } from '@/lib/relId'
import { summarizeRsvp, type RsvpSummary } from '@/lib/rsvp'
import { userLabel } from '@/lib/userLabel'

// Может ли пользователь видеть coverage этой сессии: владелец — любую; админ филиала —
// сессии групп филиала; тренер — только своих групп (#015). Гейт владения для
// coverage-эндпоинта и /coach-страниц.
//
// Лестница скоупов — staffScope (access/roles.ts), та же, что у staffCanManageGroup
// (lib/groupScope.ts) и у чата: копия правила в этом файле расходилась с копиями
// в других местах (и тянула за собой каст `{ payload } as unknown as PayloadRequest`).
//
// Правило «эта группа — в скоупе персонала» — канон (lib/groupScope.ts,
// scopeHasGroup). Раньше здесь стояла его третья копия, причём другой формы:
// `scope.groups.includes(relId(session.group) ?? -1)` — СТРОГОЕ сравнение, тогда как
// две другие копии (access/byGroup.ts, lib/groupScope.ts) сравнивают приведённые к
// строке значения. Разные представления одного id («6» и 6) — один и тот же id, и
// на записи (маршруты нитки вопроса) тренер проходил, а на экране coverage мог
// получить отказ: «чтение было строго уже записи». На текущих данных (числовые id)
// поведение прежнее; канон убирает расхождение форм.
export const coachCanSeeSession = async (
  payload: Payload,
  user: Pick<User, 'id' | 'roles' | 'branch' | 'demo'>,
  session: TrainingSession,
): Promise<boolean> => {
  const scope = await staffScope({ payload }, user)
  return scopeHasGroup(scope, relId(session.group))
}

// Coverage «приняли N из M» (kickoff §6/§8) — мера доведения текущей волны изменения.
// N = родители, подтвердившие (acked); M = родители, которым волна ушла (= по одному
// Notification на родителя за волну, H4). Только ТЕКУЩАЯ волна (changedAt == session,
// C2): ack старой правки за новую не засчитывается.
//
// Достижимость (pool #059 от brain): отдельно считаем «недостижимых» — детей группы
// БЕЗ привязанного родителя. До них волна не дошла вообще (некому слать), это не
// «не принял», а «нет канала» — тренеру видно, что нужно завести аккаунт родителя.

type CoverageStatus = 'delivered' | 'seen' | 'acked'

export type CoverageEntry = {
  parentId: number
  parentName: string
  childNames: string[]
  status: CoverageStatus
}

export type CoverageSummary = {
  total: number // M — родителей в текущей волне
  acked: number // N — подтвердили
  seen: number // открыли, но не подтвердили
  delivered: number // ещё не открывали
  pending: CoverageEntry[] // не подтвердили — кому напомнить/позвонить (H3: тренер сам)
  done: CoverageEntry[] // подтвердили
}

// Чистая агрегация (юнит-тестируемая). На вход — записи текущей волны.
export const buildCoverage = (entries: CoverageEntry[]): CoverageSummary => {
  const acked = entries.filter((e) => e.status === 'acked')
  const seen = entries.filter((e) => e.status === 'seen')
  const delivered = entries.filter((e) => e.status === 'delivered')
  return {
    total: entries.length,
    acked: acked.length,
    seen: seen.length,
    delivered: delivered.length,
    // «не открыл» холоднее «открыл, но молчит» → выше в списке на обзвон
    pending: [...delivered, ...seen],
    done: acked,
  }
}

// Вердикт нижней строки coverage-экрана (бэклог п.6): пустая волна 0/0 — это не
// «все подтвердили», а «уведомление не ушло никому». Чистая функция, юнит-тестируемая.
export type CoverageVerdict = 'empty' | 'pending' | 'done'
export const coverageVerdict = (summary: CoverageSummary): CoverageVerdict => {
  if (summary.total === 0) return 'empty'
  return summary.pending.length > 0 ? 'pending' : 'done'
}

export type CoverageResult = {
  wave: string | null // changedAt текущей волны; null → изменений нет, нечего подтверждать
  summary: CoverageSummary
  unreachable: number // дети группы без родителя — до них канал не дошёл (#059)
  rsvp: RsvpSummary // кто придёт на тренировку (по ответам родителей)
}

// ─── Сводка явки: ОДНО правило подсчёта, два входа ─────────────────────────────
//
// Правило: total = дети ГРУППЫ сессии (все, включая тех, у кого нет родителя — их
// ответ невозможен, они и есть «не ответили»), ответы — по (session × player).
//
// Раньше правило было зашито в loadCoverage, и вызвать его для НЕСКОЛЬКИХ тренировок
// было нельзя: список расписания грузил покрытие по одной сессии (пять запросов на
// тренировку), а сводку явки по тренировкам без волны не показывал вообще — ответы
// родителей были в базе, но тренер их не видел (бэклог п.7).
//
// Теперь подсчёт один (tallyRsvp), а на входе — одна сессия (loadCoverage) или весь
// список расписания (loadRsvpSummaries: два запроса на набор вместо двух на сессию).

type RsvpTally = {
  /** Группа → сколько детей в ней всего. */
  totalByGroup: Map<number, number>
  /** Группа → сколько детей без родителя (до них волна не дошла). */
  orphanByGroup: Map<number, number>
  /** Сессия → ответы родителей по этой тренировке. */
  responsesBySession: Map<number, ('going' | 'not_going')[]>
}

const tallyRsvp = async (payload: Payload, sessions: TrainingSession[]): Promise<RsvpTally> => {
  const groupIds = [...new Set(sessions.map((s) => relId(s.group)).filter((v): v is number => v != null))]
  const sessionIds = sessions.map((s) => s.id)

  const [children, rsvps] = await Promise.all([
    groupChildren(payload, groupIds),
    sessionIds.length
      ? payload.find({
          collection: 'rsvps',
          where: { session: { in: sessionIds } },
          depth: 0,
          pagination: false,
          overrideAccess: true,
        })
      : Promise.resolve({ docs: [] as { session?: unknown; response: 'going' | 'not_going' }[] }),
  ])

  const totalByGroup = new Map<number, number>()
  const orphanByGroup = new Map<number, number>()
  for (const c of children) {
    if (c.groupId == null) continue
    totalByGroup.set(c.groupId, (totalByGroup.get(c.groupId) ?? 0) + 1)
    if (c.parentId == null) orphanByGroup.set(c.groupId, (orphanByGroup.get(c.groupId) ?? 0) + 1)
  }

  const responsesBySession = new Map<number, ('going' | 'not_going')[]>()
  for (const r of rsvps.docs) {
    const sid = relId(r.session)
    if (sid == null) continue
    const list = responsesBySession.get(sid) ?? []
    list.push(r.response)
    responsesBySession.set(sid, list)
  }

  return { totalByGroup, orphanByGroup, responsesBySession }
}

/**
 * Сводки явки по набору тренировок — для списка расписания (Map: id тренировки → сводка).
 * Пустой набор → пустая карта, запросов не делаем.
 */
export const loadRsvpSummaries = async (
  payload: Payload,
  sessions: TrainingSession[],
): Promise<Map<number, RsvpSummary>> => {
  const out = new Map<number, RsvpSummary>()
  if (!sessions.length) return out
  const tally = await tallyRsvp(payload, sessions)
  for (const s of sessions) {
    const g = relId(s.group)
    out.set(
      s.id,
      summarizeRsvp(
        g != null ? (tally.totalByGroup.get(g) ?? 0) : 0,
        tally.responsesBySession.get(s.id) ?? [],
      ),
    )
  }
  return out
}

// Что показывать на экране coverage тренера.
//
// Блок подтверждений («приняли N из M») бывает только при ВОЛНЕ: без волны
// уведомлений не было, подтверждать нечего.
//
// Сводка явки («придут / не придут / не ответили») нужна ВСЕГДА: родитель отвечает
// по RSVP и на planned-тренировки (у них ещё не было изменений), и тренер должен
// видеть ответы. Раньше экран без волны показывал только «Подтверждать нечего» —
// ответы родителей были в базе, но на экране их не было (бэклог п.7).
export type CoverageScreen = {
  /** Блок подтверждений — только при волне. */
  showAck: boolean
  /** Сводка явки — всегда. */
  showRsvp: boolean
}

export const coverageScreen = (wave: string | null): CoverageScreen => ({
  showAck: wave != null,
  showRsvp: true,
})

// Серверная сборка coverage по сессии (queries + агрегация). overrideAccess —
// служебное чтение, гейт владения делает вызывающий эндпоинт/страница.
export const loadCoverage = async (payload: Payload, session: TrainingSession): Promise<CoverageResult> => {
  const groupId = relId(session.group)
  const wave = session.changedAt ?? null

  // RSVP-сводка (независимо от волны): сколько детей группы придёт/не придёт/молчит,
  // и сколько детей группы недостижимы (без родителя — до них волна не дошла).
  const tally = await tallyRsvp(payload, [session])
  const unreachable = groupId != null ? (tally.orphanByGroup.get(groupId) ?? 0) : 0
  const rsvp = summarizeRsvp(
    groupId != null ? (tally.totalByGroup.get(groupId) ?? 0) : 0,
    tally.responsesBySession.get(session.id) ?? [],
  )

  if (!wave) return { wave: null, summary: buildCoverage([]), unreachable, rsvp }

  const notifs = await payload.find({
    collection: 'notifications',
    where: { and: [{ session: { equals: session.id } }, { changedAt: { equals: wave } }] },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })

  const parentIds = [...new Set(notifs.docs.map((n) => relId(n.parent)).filter((v): v is number => v != null))]
  const playerIds = [
    ...new Set(
      notifs.docs.flatMap((n) => ((n.players as (number | Player)[]) ?? []).map(relId)).filter((v): v is number => v != null),
    ),
  ]

  const [parents, players] = await Promise.all([
    parentIds.length
      ? payload
          .find({ collection: 'users', where: { id: { in: parentIds } }, depth: 0, pagination: false, overrideAccess: true })
          .then((r) => r.docs)
      : Promise.resolve<User[]>([]),
    playerIds.length
      ? payload
          .find({ collection: 'players', where: { id: { in: playerIds } }, depth: 0, pagination: false, overrideAccess: true })
          .then((r) => r.docs)
      : Promise.resolve<Player[]>([]),
  ])

  // Подпись родителя — по канону (lib/userLabel.ts): имя, а если имени нет — почта.
  const parentNameById = new Map(parents.map((p) => [p.id, userLabel(p)]))
  const playerNameById = new Map(players.map((p) => [p.id, p.name]))

  const entries: CoverageEntry[] = notifs.docs
    .map((n) => {
      const parentId = relId(n.parent)
      if (parentId == null) return null
      const childNames = ((n.players as (number | Player)[]) ?? [])
        .map((p) => playerNameById.get(relId(p) ?? -1))
        .filter((name): name is string => Boolean(name))
      const status = n.status === 'acked' || n.status === 'seen' ? n.status : 'delivered'
      return { parentId, parentName: parentNameById.get(parentId) ?? `#${parentId}`, childNames, status }
    })
    .filter((e): e is CoverageEntry => e !== null)

  return { wave, summary: buildCoverage(entries), unreachable, rsvp }
}
