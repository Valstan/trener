import type { FieldAccess, Payload } from 'payload'

import { relId } from '@/lib/relId'

// ─────────────────────────────────────────────────────────────────────────────
// Роли и скоупинг доступа (#015 — day-1, серверный write-authz = клиентский edit-gate).
//
// Пять ролей: owner | admin | coach | parent | child.
//   • owner  — владелец сети: все филиалы, структура, назначение ролей.
//   • admin  — администратор СВОЕГО филиала (users.branch): участники и группы
//              филиала; не создаёт филиалы и не назначает owner/admin.
//   • coach  — правит ТОЛЬКО свои группы и их данные (расписание, дети группы).
//   • parent — видит ТОЛЬКО своих детей и расписание их групп.
//
// До M5 роль god-уровня называлась `admin`; миграцией batch 6 такие пользователи
// переведены в `owner`, а `admin` переопределён как филиальный администратор.
//
// Скоупинг тренера и родителя — это и есть ров (coverage «приняли N из M»):
// корректность держится на точной привязке тренер→группа и родитель→ребёнок,
// поэтому это закладывается с первого дня, а не «при росте».
// ─────────────────────────────────────────────────────────────────────────────

type Roleish = { roles?: string[] | null } | null | undefined
export type Branchish = Roleish & {
  demo?: boolean | null
  branch?: { id: string | number } | string | number | null
}

export const hasRole = (user: Roleish, ...roles: string[]): boolean =>
  Boolean(user && Array.isArray(user.roles) && roles.some((r) => user.roles!.includes(r)))

export const isOwner = (user: Roleish): boolean => hasRole(user, 'owner')

// Демо-режим (D-029): поле users.demo (saveToJWT) — пользователь порождён
// демо-туром, а не живой регистрацией. Флаг read-only для самого юзера,
// но виден в access-проверках через JWT-claim.
export const isDemo = (user: ({ demo?: boolean | null } & Roleish) | null | undefined): boolean =>
  Boolean(user?.demo)

// Полный owner-доступ (сетевой, без скоупа филиалом) — только у живого владельца.
// Демо-owner формально имеет roles: ['owner'], но в access-решениях должен вести
// себя как филиальный админ своего демо-филиала (см. adminBranchId ниже), иначе
// демо-тур получает доступ ко всей сети. UI-роутинг (какой дашборд открыть)
// остаётся на isOwner — это только про write/read-authz.
export const isFullOwner = (
  user: ({ demo?: boolean | null } & Roleish) | null | undefined,
): boolean => isOwner(user) && !isDemo(user)

// Модерация входа (M5 PR-B): самореги ждут подтверждения владельцем/админом.
// Пропущенный статус = approved: JWT-сессии, выписанные ДО ввода поля, статуса
// не несут — fail-closed здесь запер бы всех действующих пользователей.
export const isPending = (user: ({ status?: string | null } & Roleish) | null | undefined): boolean =>
  Boolean(user) && user!.status === 'pending'
export const isAdmin = (user: Roleish): boolean => hasRole(user, 'admin')
export const isCoach = (user: Roleish): boolean => hasRole(user, 'coach')
export const isParent = (user: Roleish): boolean => hasRole(user, 'parent')
export const isChild = (user: Roleish): boolean => hasRole(user, 'child')

// КАНОН «кто персонал школы» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО: персонал школы — владелец сети, админ филиала и тренер. Это РОЛЬ, а не
// скоуп: ЧТО персонал может трогать, решает лестница скоупов (`staffScope` ниже),
// а этот предикат отвечает только на вопрос «это вообще персонал?».
//
// ПОЧЕМУ отдельный канон. Правило «кто персонал» было написано в маршрутах
// по-разному:
//
//   • `isCoach(user) || isOwner(user)` — в семи coach-маршрутах (матч, счёт матча,
//     объявление, создание/правка тренировки, ответ и статус вопроса);
//
//   • `hasRole(user, 'owner', 'admin', 'coach')` — на всех coach-страницах и в
//     access коллекций (`createInOwnGroup`).
//
// Копии разошлись, и разошлись в ГЛАВНОМ. `isCoach || isOwner` — это гейт ДО-M5:
// до M5 роль `admin` была «владельцем де-факто» (god-уровень), и миграцией batch 6
// таких пользователей перевели в `owner`, а `admin` переопределили как ФИЛИАЛЬНОГО
// администратора (docs/m5-design.md §2). Гейт не переписали — и админ филиала
// перестал проходить первый рубеж:
//
//   • coach-СТРАНИЦЫ его пускают (явно: «admin филиала — полноправный staff (M5)»)
//     и рисуют формы: ScheduleComposer, MatchComposer, AnnouncementComposer,
//     CoachQuestions;
//   • access КОЛЛЕКЦИЙ его пускает: `createInOwnGroup` и `adminOrCoachOwnGroup`
//     отдают админу группы ЕГО филиала (docs/m5-design.md §5: «Везде, где сейчас
//     `isAdmin(user) → true`, становится `isOwner → true`, а admin — через фильтр
//     по группам своего филиала»);
//   • а маршрут отвечал 401 — «Форму, которую ему показали, отправить было нельзя»
//     (тот же класс, что закрыт в промте КАРМАНА #210 для комментария к матчу).
//
// Граница НЕ расширяется: что персонал может трогать, по-прежнему решает лестница
// (`staffScope` → `staffCanManageGroup` / `adminOrCoachOwnGroup`). Админ филиала
// действует в границах СВОЕГО филиала, тренер — в границах СВОИХ групп, владелец
// сети — во всех. Демо-изоляция (D-029/#166) сохранена: демо-владелец и демо-админ
// проходят этот гейт по РОЛИ, но их скоуп (демо-филиал) задаёт лестница.
//
// Гейт против возврата копии правила — access/staffRole.gates.test.ts.
export const isStaffRole = (user: Branchish | null | undefined): boolean =>
  hasRole(user, 'owner', 'admin', 'coach')

// Филиал, которым управляет админ: users.branch (id). null — не админ или филиал
// не назначен (админ без филиала не управляет ничем — fail-closed).
export const adminBranchId = (user: Branchish): number | null => {
  // Демо-owner/admin (D-029) скоупится своим демо-филиалом, как обычный
  // branch-admin — поверх проверенного M5-скоупинга ниже. Полный
  // сетевой owner-доступ остаётся только у живого владельца (isFullOwner).
  if (isDemo(user) && hasRole(user, 'owner', 'admin') && user?.branch) {
    return relId(user.branch)
  }
  if (!isAdmin(user) || !user?.branch) return null
  return relId(user.branch)
}

// Field-level: разрешить задавать значение поля только персоналу (owner/admin/coach).
// Если доступа нет — Payload отбрасывает присланное значение и применяет defaultValue.
export const adminOrStaffField: FieldAccess = ({ req: { user } }) =>
  hasRole(user, 'owner', 'admin', 'coach')

// Field-level: менять может только ЖИВОЙ owner (напр. SSO-привязка, users.demo —
// защита от самоперепривязки чужого sub; до M5 гейт назывался adminField).
// isFullOwner, не isOwner: демо-owner формально имеет roles: ['owner'], но не
// должен уметь снять с себя собственный demo-флаг (эскалация до полного owner)
// или переписать себе authProvider/externalId/login (D-029).
export const ownerField: FieldAccess = ({ req: { user } }) => isFullOwner(user as Branchish)

// Field-level гейт назначения ролей (защита от самоповышения):
//   • owner назначает любые роли;
//   • admin — только coach/parent (не owner/admin) и только в своём филиале
//     (сверка branch цели — в rolesWithinAdminBranch ниже, где есть doc/data);
//   • остальные роли менять не могут.
export const rolesField: FieldAccess = ({ req: { user }, data, doc }) => {
  if (isFullOwner(user as Branchish)) return true
  if (!isAdmin(user)) return false
  const proposed: unknown = data?.roles
  if (Array.isArray(proposed) && proposed.some((r) => r === 'owner' || r === 'admin')) return false
  // Цель — юзер того же филиала (на create сверяем присланный branch).
  const branch = adminBranchId(user as Branchish)
  if (branch == null) return false
  const targetBranch = (doc ?? data)?.branch
  const targetId = relId(targetBranch)
  return targetId != null && targetId === branch
}

// ─── Кросс-коллекционный скоупинг (async access, возвращает Where) ───────────
// Все служебные find'ы идут с overrideAccess: true — это разрывает рекурсию
// (find по 'groups' иначе снова дёрнул бы access read коллекции groups).
//
// PayloadLike — минимальный контракт служебного доступа: нужен только сам
// payload. Обычному PayloadRequest он удовлетворяет, как и «голому»
// { payload } (server-mediated роуты, где полного req нет) — поэтому каст
// `{ payload } as unknown as PayloadRequest`, который стоял в lib/groupScope.ts
// и lib/coverage.ts, больше не нужен.
export type PayloadLike = { payload: Payload }

// ID групп, где данный пользователь — тренер.
export const coachGroupIds = async (
  req: PayloadLike,
  userId: string | number,
): Promise<(string | number)[]> => {
  const res = await req.payload.find({
    collection: 'groups',
    where: { coaches: { in: [userId] } },
    depth: 0,
    limit: 1000,
    pagination: false,
    overrideAccess: true,
  })
  return res.docs.map((doc) => doc.id)
}

// КАНОН «группы филиала(ов)» (ADR-0011: одно правило — одно место).
//
// Правило: «в каких группах филиала (или филиалов) живут игроки» — это запрос групп по
// полю `branch`. Служебное чтение (overrideAccess, G90), без сортировки: правило
// отвечает на вопрос «кто в скоупе», а не «как показывать».
//
// Правило было написано в ЧЕТЫРЁХ местах своей копией этого запроса:
//   • lib/ownerBranch.ts — контекст филиала владельца (cookie) для coach-экранов;
//   • lib/chatRecipients.ts — адресаты филиальной темы чата;
//   • hooks/fanOutAnnouncement.ts — охват объявления на несколько филиалов;
//   • lib/demo/seedDemo.ts — снос демо-филиала (её нашёл уже гейт, не разведка).
// Копии совпадали с каноном по форме, но правило надо было искать в пяти местах,
// и новая копия легко могла унаследовать не тот лимит или не тот `overrideAccess`.
// Теперь читают канон все четверо; своя копия остаться не может — гейт
// lib/branchGroups.gates.test.ts краснеет на её возврат.
//
// Две формы ответа — не две реализации правила:
//   • branchGroupIds — ОДИН филиал (`branch: { equals: … }`); на этой форме написаны
//     access-правила коллекций, поэтому она не трогается;
//   • branchGroupIdsFor — СПИСОК филиалов (`branch: { in: […] }`): охват на несколько
//     филиалов (объявление). Формы `equals` и `in` дают один и тот же набор строк —
//     сверено на dev-БД (lib/groupChildren.ts, тот же приём).
//
// ⚠️ Отдельное дело — правило «кто персонал филиала» (лестница `staffScope` ниже).
// Здесь — только группы; персонал считается по лестнице, а не по `users.branch`:
// у тренера филиал = филиалы ЕГО ГРУПП, а `users.branch` канон для тренера не читает.

// ID групп филиала — скоуп филиального админа (M5). Служебный find, overrideAccess (G90).
export const branchGroupIds = async (
  req: PayloadLike,
  branchId: string | number,
): Promise<(string | number)[]> => {
  const res = await req.payload.find({
    collection: 'groups',
    where: { branch: { equals: branchId } },
    depth: 0,
    limit: 1000,
    pagination: false,
    overrideAccess: true,
  })
  return res.docs.map((doc) => doc.id)
}

// ID групп НЕСКОЛЬКИХ филиалов — тот же канон, список филиалов (охват объявления).
export const branchGroupIdsFor = async (
  req: PayloadLike,
  branchIds: readonly (string | number)[],
): Promise<(string | number)[]> => {
  if (!branchIds.length) return []
  const res = await req.payload.find({
    collection: 'groups',
    where: { branch: { in: [...branchIds] } },
    depth: 0,
    limit: 1000,
    pagination: false,
    overrideAccess: true,
  })
  return res.docs.map((doc) => doc.id)
}

// ID филиалов, в которых живут переданные группы (обратная ссылка: группы → филиалы).
export const branchIdsForGroups = async (
  req: PayloadLike,
  groupIds: (string | number)[],
): Promise<(string | number)[]> => {
  if (!groupIds.length) return []
  const groups = await req.payload.find({ collection: 'groups', where: { id: { in: groupIds } }, depth: 0, limit: 1000, pagination: false, overrideAccess: true })
  return Array.from(new Set(groups.docs.map((group) => relId(group.branch)).filter((id): id is number => id != null)))
}

// ─── Лестница скоупов персонала — ЕДИНАЯ реализация ───────────────────────────
// Кто какие группы и филиалы ведёт:
//   • живой владелец сети — все (all);
//   • админ филиала (и демо-владелец/демо-админ, скоупленные своим филиалом) —
//     группы СВОЕГО филиала;
//   • тренер — только группы, где он в coaches;
//   • родитель/ребёнок/заявитель — ни одной (у них своя, не «персональная» ось).
//
// Раньше эта лестница была скопирована в СЕМЬ мест (access/chatScope.ts ×2,
// access/byGroup.ts ×2, hooks/guardTopicGroup.ts, lib/groupScope.ts,
// lib/coverage.ts), и копии разошлись:
//   • read-скоуп чата не давал админу филиала групповые темы СВОЕГО филиала —
//     созданную тему он тут же не мог открыть (404, бэклог п.14);
//   • список целей создания давал тренеру все группы филиала, а гейт создания —
//     только его собственные («Не удалось создать чат.» без объяснения, п.15).
// Теперь все места читают ОДНУ лестницу — разойтись им больше негде.
export type StaffScope = {
  /** true — «всё» (живой владелец сети). */
  all: boolean
  /** Группы, которые персонал ведёт. */
  groups: (string | number)[]
  /** Филиалы, в которых персонал ведёт темы/объявления. */
  branches: (string | number)[]
}

export const staffScope = async (
  req: PayloadLike,
  user: (Branchish & { id?: string | number }) | null | undefined,
): Promise<StaffScope> => {
  if (!user) return { all: false, groups: [], branches: [] }
  if (isFullOwner(user)) return { all: true, groups: [], branches: [] }
  const branch = adminBranchId(user)
  if (branch != null) {
    return { all: false, groups: await branchGroupIds(req, branch), branches: [branch] }
  }
  if (isCoach(user) && user.id != null) {
    const groups = await coachGroupIds(req, user.id)
    return { all: false, groups, branches: await branchIdsForGroups(req, groups) }
  }
  return { all: false, groups: [], branches: [] }
}

// ID групп, где у данного родителя есть ребёнок.
export const parentGroupIds = async (
  req: PayloadLike,
  userId: string | number,
): Promise<(string | number)[]> => {
  const res = await req.payload.find({
    collection: 'players',
    where: { parent: { equals: userId } },
    depth: 0,
    limit: 1000,
    pagination: false,
    overrideAccess: true,
  })
  const ids = res.docs
    .map((doc) => relId(doc.group))
    .filter((g): g is number => g != null)
  return Array.from(new Set(ids))
}

// Текущая группа ребёнка берётся через player.account. При переводе тренером
// меняется player.group — старый скоуп исчезает на следующем запросе автоматически.
export const childGroupIds = async (
  req: PayloadLike,
  userId: string | number,
): Promise<(string | number)[]> => {
  const res = await req.payload.find({
    collection: 'players',
    where: { account: { equals: userId } },
    depth: 0,
    limit: 1,
    pagination: false,
    overrideAccess: true,
  })
  const group = res.docs[0]?.group
  const id = relId(group)
  return id != null ? [id] : []
}

// ID тренировок групп филиала — скоуп филиального админа для session-привязанных
// коллекций (Notifications, Rsvps). Та же плоская схема, что coachSessionIds.
export const branchSessionIds = async (
  req: PayloadLike,
  branchId: string | number,
): Promise<(string | number)[]> => {
  const groupIds = await branchGroupIds(req, branchId)
  if (!groupIds.length) return []
  const res = await req.payload.find({
    collection: 'training-sessions',
    where: { group: { in: groupIds } },
    depth: 0,
    limit: 10000,
    pagination: false,
    overrideAccess: true,
  })
  return res.docs.map((doc) => doc.id)
}

// ID тренировок групп, где данный пользователь — тренер. Нужен для scoped-read
// производных коллекций M2 (Notifications, Rsvps), которые привязаны к session, а
// не к group напрямую. Возвращаем плоский список session-id → access-фильтр
// `{ session: { in: [...] } }` (НЕ вложенный relationship-where `session.group` —
// тот заставил бы Payload джойнить training-sessions и применять их async-access,
// риск рекурсии/протечки; критик M2 H2). Служебный find — overrideAccess (G90).
export const coachSessionIds = async (
  req: PayloadLike,
  userId: string | number,
): Promise<(string | number)[]> => {
  const groupIds = await coachGroupIds(req, userId)
  if (!groupIds.length) return []
  const res = await req.payload.find({
    collection: 'training-sessions',
    where: { group: { in: groupIds } },
    depth: 0,
    limit: 10000,
    pagination: false,
    overrideAccess: true,
  })
  return res.docs.map((doc) => doc.id)
}
