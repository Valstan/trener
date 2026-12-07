import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isParent } from '@/access/roles'
import { apiErrorResponse } from '@/lib/apiErrorResponse'
import { authorNameOf } from '@/lib/authorName'
import { isStaffUser } from '@/lib/authorRole'
import { parseIdNumber } from '@/lib/clientInput'
import {
  MAX_PAYMENT_MESSAGE_BODY,
  clientTextBadInput,
  parseClientText,
} from '@/lib/clientText'
import { parentBranchIds } from '@/lib/paymentBranch'
import { sameId } from '@/lib/relId'
import { readJsonBody } from '@/lib/requestBody'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user) return NextResponse.json({ ok: false }, { status: 401 })
    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает 400 «плохой ввод».
    const raw = await readJsonBody(req)
    // Текст сообщения — по канону (lib/clientText.ts). Раньше здесь стояло
    // `raw.body.trim().slice(0, 2000)`: ТИХОЕ усечение — отправитель видел
    // «отправлено», а бухгалтерия читала обрезанное сообщение без хвоста.
    const bodyText = parseClientText(raw.body, MAX_PAYMENT_MESSAGE_BODY)
    if (!bodyText.ok) {
      return NextResponse.json(clientTextBadInput(bodyText.problem, bodyText.max), { status: 400 })
    }

    // Идентификаторы — по канону (lib/clientInput.ts): положительное целое.
    // Раньше стояла проверка только «isInteger»: id 0 проходил и нить не находилась,
    // и клиент получал 403 «не твоя» — мусорный ввод выглядел как отказ по правам.
    // ФОРМА — числовая (parseIdNumber): тело запроса — это JSON, и тип значения
    // здесь часть контракта (канон, lib/clientInput.ts).
    const requestedThreadId = parseIdNumber(raw.threadId)
    // disableErrors: «нет такой нити» ИЛИ «не твоя» — это null (штатный отказ), а
    // сбой базы — исключение: раньше `.catch(() => null)` делал все три случая
    // одинаковыми, и по журналу было не отличить отказ по делу от упавшей базы.
    let thread = requestedThreadId != null
      ? await payload.findByID({
          collection: 'payment-threads',
          id: requestedThreadId,
          depth: 0,
          user,
          overrideAccess: false,
          disableErrors: true,
        })
      : null

    if (isParent(user) && !thread) {
      const branchId = parseIdNumber(raw.branchId)
      if (branchId == null) return NextResponse.json({ ok: false }, { status: 400 })
      // Филиалы родителя — тот же резолв, что у страницы parent/payment-chat
      // (lib/paymentBranch.ts): филиал группы ребёнка ?? собственный филиал ребёнка.
      // Раньше здесь брался только филиал группы, и ребёнок без группы получал 403
      // при отправке из формы, которую страница ему показала (бэклог п.16).
      const branchIds = await parentBranchIds(payload, user.id)
      // Сравнение id'ов — по канону (lib/relId.ts, sameId). Раньше здесь стояло
      // строгое `branchIds.includes(branchId)` — своя форма того же правила.
      if (!branchIds.some((id) => sameId(id, branchId)))
        return NextResponse.json({ ok: false }, { status: 403 })
      const existing = await payload.find({ collection: 'payment-threads', where: { and: [{ parent: { equals: user.id } }, { branch: { equals: branchId } }] }, depth: 0, limit: 1, overrideAccess: true })
      // user — иначе demoGuestLimit хук не увидит демо-автора и лимит 5 не сработает (C2).
      try {
        thread = existing.docs[0] ?? await payload.create({ collection: 'payment-threads', data: { parent: user.id, branch: branchId, lastMessageAt: new Date().toISOString() }, user, overrideAccess: true })
      } catch (err) {
        // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
        const known = apiErrorResponse(err)
        if (known) return known
        throw err
      }
    }

    // Бухгалтерия = владелец ИЛИ админ филиала (нить его филиала — гейт держит
    // scoped read выше: findByID под ролью не отдаст чужую нить).
    const isStaff = isStaffUser(user)
    if (!thread || !(isParent(user) || isStaff)) return NextResponse.json({ ok: false }, { status: 403 })
    const now = new Date().toISOString()
    // authorName: имя, а не email — email сотрудника попадал в НЕИЗМЕНЯЕМОЕ
    // сообщение, видимое родителю, у любого сотрудника без имени.
    // Имя автора — по канону (lib/authorName.ts): имя КАК ЕСТЬ, надпись у места
    // своя, снимок обрезан по своей границе (lib/clientText.ts).
    const authorName = authorNameOf(user, isStaff ? 'Бухгалтерия школы' : 'Родитель')
    await payload.create({ collection: 'payment-messages', data: { thread: thread.id, author: user.id, authorName, authorRole: isStaff ? 'staff' : 'parent', body: bodyText.value }, user, overrideAccess: true })
    await payload.update({ collection: 'payment-threads', id: thread.id, data: { lastMessageAt: now }, overrideAccess: true })
    return NextResponse.json({ ok: true, threadId: thread.id })
  } catch (err) {
    // Причина не теряется: маршрут раньше вовсе не ловил ошибки — сбой базы
    // уходил в 500 Next.js без записи в журнал, и по журналу было не понять,
    // что именно сломалось.
    console.error('[payment-chat/message POST]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
