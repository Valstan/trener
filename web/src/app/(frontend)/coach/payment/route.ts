import config from '@payload-config'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'
import { getPayload } from 'payload'

import { adminBranchId, branchGroupIds, isFullOwner } from '@/access/roles'
import { branchChildrenWhere } from '@/lib/branchChildren'
import { isRealClientDate, parseIdNumber } from '@/lib/clientInput'
import { MAX_PAYMENT_NOTE, clientTextBadInput, parseClientText } from '@/lib/clientText'
import { amountValid, paidRangeValid } from '@/lib/paymentInput'
import { readJsonBody } from '@/lib/requestBody'

// POST { playerId, paidUntil, paidFrom?, amount?, note? } → запись абонемента (M8).
// Ведут владелец и админ филиала (дети групп филиала И дети филиала без группы —
// раньше безгрупповой ребёнок был виден в форме, а запись по нему отбивалась 403).
// Продление = новая запись (журнал), server-mediated; штамп recordedBy/branch и
// G211-гейт границы — в stampSubscription.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user) return NextResponse.json({ ok: false }, { status: 401 })

    const branch = adminBranchId(user)
    // isFullOwner, не isOwner (#015): демо-owner формально roles:['owner'] — с
    // isOwner он проходил бы мимо скоупа админа и мог бы записать оплату ребёнку
    // ЖИВОГО филиала (раньше прикрывал только хук stampSubscription — защита
    // второго порядка). Демо-owner попадает в ветку админа своего демо-филиала.
    if (!isFullOwner(user) && branch == null) return NextResponse.json({ ok: false }, { status: 401 })

    // Тело — через канон (lib/requestBody.ts). Раньше тело читалось как
    // `parsed = (await req.json()) as …`: тело `null` — ВАЛИДНЫЙ JSON, req.json()
    // его не бросает, и `parsed.playerId` падал TypeError'ом → 500 вместо 400
    // «плохой ввод».
    const parsed = await readJsonBody(req)

    // Идентификатор ребёнка — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояла проверка только «typeof number»: id 0 проходил и ребёнок не
    // находился (403/404) — клиентский мусор выглядел как отказ по делу.
    const playerId = parseIdNumber(parsed.playerId)
    // «Оплачено по» — по канону (lib/clientInput.ts): дата разбирается И существует
    // как календарная. Раньше стояла проверка только «new Date(…).getTime() не NaN»,
    // а JS разбирает «2026-02-30» (30 февраля) в 2 марта — и такая дата доходила
    // до БД, где её отвергала уже сама база.
    const paidUntil = typeof parsed.paidUntil === 'string' ? parsed.paidUntil : ''
    if (playerId == null || !isRealClientDate(paidUntil)) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    const paidFrom = typeof parsed.paidFrom === 'string' && parsed.paidFrom ? parsed.paidFrom : null
    // «Оплачено с» — ТОЖЕ по канону. Раньше эту дату проверял только порядок
    // (paidRangeValid → Date.parse), а календарной реальности не проверял никто:
    // «2026-02-30» (30 февраля) проходило и ТИХО превращалось в 2 марта в журнале
    // оплат — бухгалтер вводил «оплачено с 30.02.2026», а в базе и на экране было
    // «02.03.2026». Одна и та же дата в одном и том же маршруте проверялась по
    // разному: «оплачено по» — по канону, «оплачено с» — нет.
    if (paidFrom != null && !isRealClientDate(paidFrom)) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    if (!paidRangeValid(paidFrom, paidUntil)) {
      return NextResponse.json({ error: '«Оплачено с» позже «оплачено по»' }, { status: 400 })
    }
    // Сумма — по контракту тела JSON: число либо «не задана» (undefined/null).
    // НЕ-число (строка «2500», true, объект) — это мусор, и раньше он ТИХО
    // превращался в «суммы нет»: запись оплаты создавалась БЕЗ суммы, а
    // бухгалтер считал, что отметил сумму, — и в журнале оплат её не было.
    // Все прочие поля маршрута отвергают мусор кодом 400 (идентификатор —
    // parseIdNumber, даты — isRealClientDate, заметка — parseClientText); сумма
    // была единственным исключением.
    if (parsed.amount != null && typeof parsed.amount !== 'number') {
      return NextResponse.json({ error: 'Проверьте сумму' }, { status: 400 })
    }
    const amount = typeof parsed.amount === 'number' ? parsed.amount : null
    if (!amountValid(amount)) {
      return NextResponse.json({ error: 'Проверьте сумму' }, { status: 400 })
    }
    // Заметка об оплате — по канону (lib/clientText.ts). Раньше здесь стояло
    // `parsed.note.trim().slice(0, 200)`: ТИХОЕ усечение — бухгалтерия читала
    // обрезанную заметку, а отправитель об этом не знал.
    const noteText = parseClientText(parsed.note, MAX_PAYMENT_NOTE)
    if (!noteText.ok && noteText.problem === 'too-long') {
      return NextResponse.json(clientTextBadInput(noteText.problem, noteText.max), { status: 400 })
    }

    // Скоуп админа филиала: ребёнок в группе филиала ИЛИ безгрупповой ребёнок
    // филиала. Правило «дети филиала» — канон (lib/branchChildren.ts).
    if (!isFullOwner(user) && branch != null) {
      const groupIds = await branchGroupIds({ payload }, branch)
      const owned = await payload.find({
        collection: 'players',
        where: {
          and: [{ id: { equals: playerId } }, branchChildrenWhere([branch], groupIds)],
        },
        limit: 1,
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })
      if (!owned.docs.length) return NextResponse.json({ ok: false }, { status: 403 })
    }

    await payload.create({
      collection: 'subscriptions',
      data: {
        player: playerId,
        paidUntil,
        paidFrom,
        amount,
        note: noteText.ok ? noteText.value : null,
      },
      overrideAccess: true,
      user,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[coach/payment]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
