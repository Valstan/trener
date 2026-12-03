import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { apiErrorResponse } from '@/lib/apiErrorResponse'
import { authorNameOf } from '@/lib/authorName'
import { authorRoleOf } from '@/lib/authorRole'
import { parseMessageCreate } from '@/lib/chatInput'
import { markTopicRead } from '@/lib/chatRead'
import { relId } from '@/lib/relId'
import { consentRequiredResponse } from '@/lib/consentGate'
import { readJsonBody } from '@/lib/requestBody'

// POST { topicId, body } → реплика в тему (M9). Писать может любой участник группы,
// включая родителя, поэтому create в коллекции закрыт наглухо, а участие проверяется
// здесь — попыткой ПРОЧИТАТЬ тему под ролью автора (overrideAccess:false). Не нашлось —
// значит не участник; 404 без различения «нет темы» и «не твоя» (анти-enumeration).
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user) return NextResponse.json({ ok: false }, { status: 401 })
    // 152-ФЗ: родитель без согласия не подтверждает и не спрашивает (аудит #057 (c)).
    const consentGate = await consentRequiredResponse(payload, user)
    if (consentGate) return consentGate

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и разбор входа сам даёт 400 «плохой ввод».
    const raw = await readJsonBody(req)
    const input = parseMessageCreate(raw)
    if (!input) return NextResponse.json({ ok: false }, { status: 400 })

    // disableErrors: «нет темы» или «не наша» — это null, а не исключение:
    // иначе сбой базы выглядел бы так же, как отказ (раньше оба случая давали
    // 404, и по журналу нельзя было их различить).
    const topic = await payload.findByID({
      collection: 'chat-topics',
      id: input.topicId,
      depth: 0,
      user,
      overrideAccess: false,
      disableErrors: true,
    })
    if (!topic) return NextResponse.json({ ok: false }, { status: 404 })
    if (topic.closed) return NextResponse.json({ ok: false, reason: 'closed' }, { status: 409 })

    const groupId = relId(topic.group)
    const branchId = relId(topic.branch)

    // Роль автора — канон (lib/authorRole.ts). Раньше здесь стояла своя копия
    // правила, и копия в комментариях к матчу забывала админа филиала.
    const authorRole = authorRoleOf(user)
    // Роль не распознана → сообщение не отправляем (fail-closed). Практически
    // недостижимо: тему чата без роли не видно (access/chatScope.ts отдаёт
    // заявителю без подтверждённой роли false) — до сюда доходит только
    // участник комнаты.
    if (!authorRole) return NextResponse.json({ ok: false }, { status: 403 })

    await payload.create({
      collection: 'chat-messages',
      data: {
        topic: topic.id,
        ...(groupId != null ? { group: groupId } : {}),
        ...(branchId != null ? { branch: branchId } : {}),
        scope: topic.scope ?? 'group',
        room: topic.room ?? 'adults',
        author: user.id,
        // Снимок имени: аккаунт удалят — переписка останется читаемой.
        // Имя автора — по канону (lib/authorName.ts): имя КАК ЕСТЬ (снимок показывает
        // ровно то, что в имени пользователя), снимок обрезан по своей границе
        // (lib/clientText.ts). Раньше users.name был без границы, а снимок — с
        // границей 120, и длинное имя (например, из профиля VK) РОНАЛО запись
        // сообщения на валидации поля.
        authorName: authorNameOf(user, user.email),
        authorRole,
        body: input.body,
      },
      // user — иначе demoGuestLimit хук (req.user.demo) не увидит демо-автора и лимит
      // 5 сущностей на витринного посетителя не сработает (C2).
      user,
      overrideAccess: true,
    })

    // Сортировка тем — по свежести. Пишем служебно (overrideAccess): родитель не
    // имеет права update на тему, но его сообщение обязано её поднять.
    await payload.update({
      collection: 'chat-topics',
      id: topic.id,
      data: { lastMessageAt: new Date().toISOString() },
      overrideAccess: true,
    })

    // Своя реплика не должна гореть у автора как непрочитанная — она же и подняла
    // lastMessageAt. Без этого индикатору перестают верить с первого же сообщения.
    await markTopicRead(payload, user.id, topic.id)

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[chat/message POST]', err)
    // Публичная ошибка Payload (лимит демо D-029) — отдаём её текст и статус форме.
    const known = apiErrorResponse(err)
    if (known) return known
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
