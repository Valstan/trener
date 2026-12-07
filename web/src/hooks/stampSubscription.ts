import type { CollectionBeforeChangeHook } from 'payload'

import type { Player, Subscription } from '../payload-types'
import { adminBranchId } from '../access/roles'
import { relId, sameId } from '../lib/relId'
import { resolvePlayerBranch } from '../lib/playerBranch'

// Штамп записи оплаты (M8 доводка 09.08), beforeChange на create:
//   • recordedBy — КТО отметил оплату (раньше запись была анонимной: владелец не
//     мог ответить «кто и когда отметил эту оплату»);
//   • branch — денорм филиала НА МОМЕНТ записи: филиал выводился через
//     player→group→branch, а #111 умеет переводить ребёнка между группами —
//     без денорма история выручки филиала переписывалась задним числом;
//   • гейт границы для админа филиала — G211-класс: access-Where на СОЗДАНИИ
//     ничего не ограничивает (Payload проверяет только истинность результата
//     access.create), поэтому «чужого ребёнка не записать» держит хук.
// Служебные find'ы — overrideAccess (G90). Работает и для админки, и для
// server-mediated маршрута (тот передаёт user).
//
// ГРАНИЦА ФИЛИАЛА — fail-closed. Раньше чтение ребёнка, сама проверка филиала и
// штамп лежали в одном try/catch, и catch проглатывал всё, что не было
// «Оплату можно записать только ребёнку своего филиала» (отличали по ТЕКСТУ
// сообщения — хрупкий признак). Последствие: сбой чтения ребёнка (база упала)
// выглядел как «филиал определить не удалось» — и запись всё равно создавалась:
//   • без штампа филиала (денорм пустой — платёж не виден в истории филиала);
//   • БЕЗ ПРОВЕРКИ ГРАНИЦЫ: админ филиала мог записать оплату ребёнку чужого
//     филиала (достаточно, чтобы чтение ребёнка упало).
// Теперь сбой чтения виден в журнале, и для админа филиала он означает отказ:
// границу, которую нельзя проверить, не проходят вслепую. Владелец сети
// (myBranch = null) ограничен только своими правами — ему отказ не мешает.
//
// ШТАМПЫ АВТОРИТЕТНЫ. Раньше хук заполнял их «только если пусто»
// (`data.recordedBy == null`, `data.branch == null`) — и присланное клиентом
// значение ПОБЕЖДАЛО: `POST /api/subscriptions` с чужим `recordedBy`/`branch`
// проходил (у subscriptions write идёт через REST, а access-Where на создании
// не фильтрует — G211). Теперь сервер перетирает присланное значение — так же,
// как `contentHash` в hooks/guardLegalDocument.ts. Плюс сами поля закрыты на
// запись (канон «поле-штамп ставит сервер», access/serverStampedField.ts).
export const stampSubscription: CollectionBeforeChangeHook<Subscription> = async ({
  data,
  operation,
  req,
}) => {
  if (operation !== 'create' || !data) return data

  // «Кто записал» — тот, кто записал. Значение из тела запроса не принимается.
  data.recordedBy = req.user ? req.user.id : null

  const playerId = relId(data.player)
  if (playerId == null) return data

  // Филиал, которым админ ведёт запись (null — владелец сети: ему не ограничено).
  const myBranch = req.user ? adminBranchId(req.user) : null

  let player: Player | null = null
  try {
    // disableErrors: «нет такого ребёнка» — штатный исход (null), а сбой базы —
    // исключение: причина уходит в catch ниже, а не теряется (канон
    // lib/dbRead.ts — тот же приём на чтении записи).
    player = await req.payload.findByID({
      collection: 'players',
      id: playerId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
  } catch (err) {
    req.payload.logger.error(
      { err, playerId },
      '[subscription] не удалось прочитать ребёнка — филиал записи не определён',
    )
    if (myBranch != null) {
      throw new Error('Не удалось проверить филиал ребёнка — оплату не записали')
    }
    return data
  }

  // Филиал ребёнка — по общему правилу (lib/playerBranch.ts): филиал ЕГО группы,
  // иначе собственный филиал ребёнка.
  const { branchId } = player
    ? await resolvePlayerBranch(req.payload, player)
    : { branchId: null as number | null }

  // Проверка границы — ВНЕ try/catch: отказ по делу и сбой чтения больше не
  // различаются по тексту сообщения, а значит и не могут быть перепутаны.
  // Сравнение id'ов — по канону (lib/relId.ts, sameId). Раньше здесь стояло
  // `String(branchId) !== String(myBranch)` — своя форма того же правила.
  if (myBranch != null && !sameId(branchId, myBranch)) {
    throw new Error('Оплату можно записать только ребёнку своего филиала')
  }

  // Денорм филиала на момент оплаты — авторитетный: значение из тела запроса
  // не принимается, филиал — по канону (lib/playerBranch.ts). Пусто, если
  // филиал определить нечем (ребёнок без группы и без своего филиала).
  data.branch = branchId != null ? Number(branchId) : null

  return data
}
