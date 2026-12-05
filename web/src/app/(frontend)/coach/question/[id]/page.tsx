import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { getPayload } from 'payload'
import React from 'react'

import { hasRole, isFullOwner } from '@/access/roles'
import type { Group, User } from '@/payload-types'
import { authorLabel } from '@/lib/authorName'
import { parseIdParam } from '@/lib/clientInput'
import { readByIdOrNull } from '@/lib/dbRead'
import { staffCanManageGroup } from '@/lib/groupScope'
import { relId } from '@/lib/relId'
import { threadMessages, type ThreadMessage } from '@/lib/threadMessages'

import { AppShell, staffTabs } from '../../../components/AppShell'
import { MarkRead } from './MarkRead'
import { ReplyForm } from '../../../components/ReplyForm'
import { ThreadMessages } from '../../../components/ThreadMessages'

// Нитка чата M4 глазами тренера: голова (вопрос родителя) + реплики + форма ответа.
// #015: тренер видит ТОЛЬКО нитки своих групп (проверка владения, 404 без различения).
export const dynamic = 'force-dynamic'

const CoachThreadPage = async ({ params }: { params: Promise<{ id: string }> }) => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user) redirect('/login')
  if (!hasRole(user, 'owner', 'admin', 'coach')) redirect('/') // admin филиала — полноправный staff (M5)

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
  if (!question) notFound()

  const groupId = relId(question.group)
  // Владение ниткой — по КАНОНУ (lib/groupScope.ts): та же лестница, что у маршрутов
  // ответа и статуса на ЭТОЙ нитке.
  //
  // Раньше гейт был написан здесь своей строкой (`isOwner` + «админ филиала / тренер»)
  // — вторая копия правила. И копия разошлась с каноном ровно в ДЕМО-владельце:
  // `isOwner` для него true (roles:['owner'], demo:true — D-029/#166), а вопрос
  // читается с overrideAccess, то есть гейт коллекции его не держит. Итог: демо-тур
  // открывал живую нитку — текст вопроса, имя и телефон родителя. На ЗАПИСЬ (reply,
  // status) тот же демо-владелец получал 403: чтение было строго шире записи.
  //
  // Теперь гейт один: `staffCanManageGroup` (живой владелец — любая группа; админ
  // филиала и демо-владелец — своего филиала; тренер — свои группы).
  const ownsThread =
    groupId != null ? await staffCanManageGroup(payload, user, groupId) : isFullOwner(user)
  if (!ownsThread) notFound()

  // Обогащающие чтения (подпись нитки: группа и родитель). «Записи нет» — тихий
  // null, сбой базы — причина в журнале (канон lib/dbRead.ts). Раньше тут стояло
  // `.catch(() => null)`: сбой базы тихо убирал имя группы/родителя из подписи,
  // страница рисовалась, и по журналу было не видно, что часть данных не прочитана.
  // Экран рисуется ровно как раньше — меняется только то, что видно в журнале.
  const [group, parent, replies] = await Promise.all([
    groupId != null
      ? readByIdOrNull<Group>(
          payload,
          { collection: 'groups', id: groupId, depth: 0 },
          {
            context: { groupId },
            errorText: '[coach/question] группа не прочиталась — подпись нитки без названия группы',
          },
        )
      : null,
    relId(question.parent) != null
      ? readByIdOrNull<User>(
          payload,
          { collection: 'users', id: relId(question.parent)!, depth: 0 },
          {
            context: { parentId: relId(question.parent) },
            errorText: '[coach/question] родитель не прочитан — подпись нитки без имени родителя',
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

  // Подпись родителя — по канону имён (lib/authorName.ts): имя КАК ЕСТЬ, а имени
  // нет — надпись места («Родитель»). Раньше стояло `parent?.name ?? 'Родитель'`:
  // имя из одних пробелов считалось именем, и подпись становилась пустой.
  const parentName = authorLabel(parent?.name, 'Родитель')

  // Переписка — по канону (lib/threadMessages.ts): голова (вопрос) + реплики,
  // подпись автора — по правилу имён (lib/authorName.ts).
  //
  // Раньше переписку собирал сам экран, и подпись автора считалась здесь своей
  // строкой — по НАЛИЧИЮ имени, тогда как на экране родителя — по РОЛИ. Две
  // половины одного правила считали по-разному, а имя у тренера (у users.name
  // нет обязательности) бывает пустым — и подпись становилась пустой.
  const messages: ThreadMessage[] = threadMessages({
    head: { body: question.body, createdAt: question.createdAt ?? null },
    parentName: parent?.name,
    parentFallback: 'Родитель',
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
    <AppShell title="Переписка" back={{ href: '/coach/questions' }} tabs={staffTabs(user)} active="questions">
      <MarkRead questionId={questionId} status={question.status} />
      <p className="muted" style={{ margin: '0 0 1rem' }}>
        {parentName}
        {parent?.phone ? ` · ${parent.phone}` : ''} · {group?.name ?? 'Группа'}
      </p>
      <ThreadMessages messages={messages} />
      <h2 className="section-title">Ответить</h2>
      <ReplyForm action={`/coach/question/${questionId}/reply`} placeholder="Ответ родителю" />
    </AppShell>
  )
}

export default CoachThreadPage
