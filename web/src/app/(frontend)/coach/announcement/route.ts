import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'

import { adminBranchId, isFullOwner, isStaffRole } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import {
  MAX_ANNOUNCEMENT_BODY,
  MAX_ANNOUNCEMENT_TITLE,
  clientTextBadInput,
  parseClientText,
} from '@/lib/clientText'
import { staffCanManageGroup } from '@/lib/groupScope'
import { sameId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

// POST { groupId, title, body, triggersPush? } → объявление тренера группе (M3-PR10).
// #015: тренер шлёт ТОЛЬКО в свои группы (проверяем владение: группа.coaches ∋ user).
// Создаём через local API с overrideAccess (автор/публикация — server-set, не из
// клиента); afterChange-хук (fanOutAnnouncement) делает best-effort пуш при triggersPush.
// server-mediated, как /parent/rsvp.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    // Персонал школы — по канону (access/roles.ts, isStaffRole): владелец сети,
    // админ филиала, тренер. Границы (чьи группы/филиалы) — ниже.
    if (!user || !isStaffRole(user)) return NextResponse.json({ ok: false }, { status: 401 })

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает 400 «плохой ввод».
    const parsed = await readJsonBody(req)
    // Идентификатор группы — по канону (lib/clientInput.ts): положительное целое.
    const groupId = parseIdNumber(parsed.groupId)
    const title = parsed.title
    const body = parsed.body
    const triggersPush = parsed.triggersPush
    const scope = parsed.scope
    const branchIds = parsed.branchIds
    const pinned = parsed.pinned

    // Текст объявления — по канону (lib/clientText.ts): границы объявлены в
    // коллекции, в клиентской форме и здесь — в одном месте. Раньше маршрут
    // проверял только «непусто» (`typeof title === 'string' ? title.trim() : ''`),
    // и слишком длинный заголовок ловился валидацией Payload: 400 с ВНУТРЕННИМ
    // английским текстом («The following field is invalid: …») — клиентский мусор
    // выглядел как «ошибка сервера». Теперь это 400 «плохой ввод».
    const titleText = parseClientText(title, MAX_ANNOUNCEMENT_TITLE)
    if (!titleText.ok) {
      return NextResponse.json(clientTextBadInput(titleText.problem, titleText.max), { status: 400 })
    }
    const bodyText = parseClientText(body, MAX_ANNOUNCEMENT_BODY)
    if (!bodyText.ok) {
      return NextResponse.json(clientTextBadInput(bodyText.problem, bodyText.max), { status: 400 })
    }

    // Охват (M5 PR-C): сеть и закреп — только ЖИВОЙ владелец; филиал — живой владелец любой,
    // admin/демо-владелец — только свой (adminBranchId); тренеру — группа как раньше.
    // `isOwner` здесь пропускал демо-владельца к живым филиалам (D-029/#166, 23.08).
    const scopeStr = scope === 'branch' || scope === 'network' ? scope : 'group'
    const fullOwner = isFullOwner(user)
    if ((scopeStr === 'network' || pinned === true) && !fullOwner) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }
    const branchList =
      scopeStr === 'branch'
        ? (Array.isArray(branchIds) ? branchIds : []).filter((b): b is number => typeof b === 'number')
        : []
    if (scopeStr === 'branch' && !branchList.length) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }
    if (scopeStr === 'branch' && !fullOwner) {
      const myBranch = adminBranchId(user)
      if (myBranch == null || branchList.some((b) => !sameId(b, myBranch))) {
        return NextResponse.json({ ok: false }, { status: 403 })
      }
    }
    if (scopeStr === 'group' && groupId == null) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    // Владение группой — лестница lib/groupScope (живой владелец — любая; admin и
    // демо-владелец — свой филиал; тренер — свои).
    if (scopeStr === 'group' && !(await staffCanManageGroup(payload, user, groupId as number))) {
      return NextResponse.json({ ok: false }, { status: 403 })
    }

    await payload.create({
      collection: 'announcements',
      data: {
        author: user.id,
        scope: scopeStr,
        group: scopeStr === 'group' ? (groupId as number) : null,
        branches: branchList.length ? branchList : null,
        pinned: pinned === true,
        title: titleText.value,
        body: bodyText.value,
        triggersPush: triggersPush === true,
        publishedAt: new Date().toISOString(),
      },
      overrideAccess: true,
      // user прокидывается в req.user хуков — guardScope (beforeValidate) сверяет
      // владельца и под overrideAccess.
      user,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[coach/announcement]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
