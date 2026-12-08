import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { getPayload } from 'payload'
import React from 'react'

import { isParent, isPending } from '@/access/roles'
import type { Group } from '@/payload-types'
import { parseIdParam } from '@/lib/clientInput'
import { readByIdOrNull } from '@/lib/dbRead'
import { relId, sameId } from '@/lib/relId'
import { requireConsentPage } from '@/lib/consentGate'
import { threadMessages, type ThreadMessage } from '@/lib/threadMessages'

import { AppShell, PARENT_TABS } from '../../../components/AppShell'
import { ReplyForm } from '../../../components/ReplyForm'
import { ThreadMessages } from '../../../components/ThreadMessages'

// Нитка чата M4 глазами родителя: его вопрос + ответы тренера + форма реплики.
// #015: родитель видит ТОЛЬКО свои нитки (question.parent === user, 404 без различения).
export const dynamic = 'force-dynamic'

const ParentThreadPage = async ({ params }: { params: Promise<{ id: string }> }) => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user) redirect('/login')
  if (isPending(user)) redirect('/pending')
  if (!isParent(user)) redirect('/')
  // 152-ФЗ: родитель без записанного согласия не видит данные ребёнка
  // (аудит #057 (c); раньше гейт стоял только на /parent).
  await requireConsentPage(payload, user)

  const { id } = await params
  // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
  const questionId = parseIdParam(id)
  if (questionId == null) notFound()

  // disableErrors: «нет такого вопроса» — null (страница 404), а сбой базы —
  // исключение: раньше `.catch(() => null)` делал оба случая одинаковыми.
  const question = await payload.findByID({
    collection: 'questions',
    id: questionId,
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
  })
  // Владение — по канону сравнения id'ов (lib/relId.ts, sameId): «6» и 6 — один id.
  // Раньше стояло `relId(question.parent) !== user.id` — своя форма того же правила:
  // левая часть приводилась к числу, а `user.id` сравнивался как есть, и строковый
  // id выглядел чужим (страница 404 на СВОЕЙ нитке).
  if (!question || !sameId(question.parent, user.id)) notFound()

  // Обогащающее чтение (подпись: название группы). «Группы нет» — тихий null, а
  // сбой базы — причина в журнале (канон lib/dbRead.ts). Раньше тут стояло
  // `.catch(() => null)`: сбой базы тихо убирал название группы из подписи, и по
  // журналу было не видно, что часть данных не прочитана. Экран прежний.
  const [group, replies] = await Promise.all([
    relId(question.group) != null
      ? readByIdOrNull<Group>(
          payload,
          { collection: 'groups', id: relId(question.group)!, depth: 0 },
          {
            context: { groupId: relId(question.group) },
            errorText: '[parent/ask] группа не прочиталась — подпись нитки без названия группы',
          },
        )
      : null,
    payload.find({
      collection: 'question-messages',
      where: { question: { equals: questionId } },
      sort: 'createdAt',
      depth: 1,
      limit: 500,
      pagination: false,
      overrideAccess: true,
    }),
  ])

  // Переписка — по канону (lib/threadMessages.ts): голова (вопрос) + реплики,
  // подпись автора — по правилу имён (lib/authorName.ts).
  //
  // Раньше переписку собирал сам экран, и подпись автора считалась здесь своей
  // строкой: по роли у ответа тренера, по наличию имени у имени родителя. Имя у
  // родителя бывает пустым (у users.name нет обязательности), и тогда подпись
  // становилась ПУСТОЙ. Канон имён такой случай уже трактует однозначно: имени
  // нет — значит подпись места.
  const messages: ThreadMessage[] = threadMessages({
    head: { body: question.body, createdAt: question.createdAt ?? null },
    parentName: user.name,
    parentFallback: 'Вы',
    coachFallback: 'Тренер',
    replies: replies.docs.map((m) => ({
      id: m.id,
      author: m.author,
      authorRole: m.authorRole,
      body: m.body,
      createdAt: m.createdAt ?? null,
    })),
  })

  return (
    <AppShell title="Переписка с тренером" back={{ href: '/parent/ask' }} tabs={PARENT_TABS} active="ask">
      <p className="muted" style={{ margin: '0 0 1rem' }}>{group?.name ?? 'Группа'}</p>
      <ThreadMessages messages={messages} />
      <h2 className="section-title">Написать ещё</h2>
      <ReplyForm action={`/parent/question/${questionId}/reply`} placeholder="Сообщение тренеру" />
    </AppShell>
  )
}

export default ParentThreadPage
