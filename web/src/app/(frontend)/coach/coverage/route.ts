import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { hasRole } from '@/access/roles'
import { parseIdParam } from '@/lib/clientInput'
import { coachCanSeeSession, loadCoverage } from '@/lib/coverage'

// GET /coach/coverage?sessionId=N → живое обновление экрана coverage тренера.
//
// ЭТОГО МАРШРУТА НЕ БЫЛО. Компонент CoverageView (coach/session/[id]) опрашивает
// `/coach/coverage` каждые 15 секунд — ради живой цифры «приняли N из M», ради
// которой этот экран и сделан. Но маршрут никогда не был создан: запрос уходил
// в 404, тело ответа не парсилось, а catch в компоненте глотал ошибку МОЛЧА
// («оставляем прежние данные»). Итог: тренер видел цифры на момент открытия
// страницы навсегда, и ни один признак на экране об этом не говорил.
//
// Доступ — тот же гейт, что у самой страницы тренера (/coach/session/[id]):
// персонал (owner/admin/coach) и только свои сессии (coachCanSeeSession: владелец
// сети — все, админ филиала — группы своего филиала, тренер — свои группы).
// Чужую сессию не выдаём даже по факту существования → 404, как на странице.
//
// Ответ — ровно тот же CoverageResult, что и страница: wave, summary, unreachable,
// rsvp. Клиент ждёт { ok: true, ...покрытие }.
export const dynamic = 'force-dynamic'

export const GET = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user || !hasRole(user, 'owner', 'admin', 'coach')) {
      return NextResponse.json({ ok: false }, { status: 401 })
    }

    // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояло своё «Number(...) + isInteger»: строка «1e3» приводилась к id 1000.
    const sessionId = parseIdParam(new URL(req.url).searchParams.get('sessionId'))
    if (sessionId == null) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    // disableErrors: «нет такой тренировки» — null (штатный 404), а сбой базы —
    // исключение (500 + причина в журнале). Раньше `.catch(() => null)` делал
    // оба случая одинаковыми: тренер при сбое видел «тренировки нет».
    const session = await payload.findByID({
      collection: 'training-sessions',
      id: sessionId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    if (!session) return NextResponse.json({ ok: false }, { status: 404 })
    // Гейт владения — тот же, что на странице. Отказ не различает «нет такой
    // тренировки» и «не твоя» (анти-enumeration).
    if (!(await coachCanSeeSession(payload, user, session))) {
      return NextResponse.json({ ok: false }, { status: 404 })
    }

    const coverage = await loadCoverage(payload, session)
    return NextResponse.json({ ok: true, ...coverage })
  } catch (err) {
    console.error('[coach/coverage]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
