import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { redirect } from 'next/navigation'
import { getPayload } from 'payload'
import React from 'react'

import type { Group, User } from '@/payload-types'
import { hasRole } from '@/access/roles'
import { loadOwnerBranch } from '@/lib/ownerBranch'
import { relId } from '@/lib/relId'
import { userLabel } from '@/lib/userLabel'

import { AppShell, staffTabs } from '../../components/AppShell'
import { BranchSwitcher } from '../../components/BranchSwitcher'
import { CoachQuestions, type QuestionItem } from './CoachQuestions'

// Инбокс вопросов тренеру (M3-PR11). Доступ: персонал; читается scoped (тренер — вопросы
// своих групп, #015). Имя/контакт родителя тренеру виден (он ведёт ребёнка) — для ответа
// оффлайн. Вне coverage (F1). Двусторонняя переписка — M4.
export const dynamic = 'force-dynamic'

const CoachQuestionsPage = async () => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user) redirect('/login')
  if (!hasRole(user, 'owner', 'admin', 'coach')) redirect('/') // admin филиала — полноправный staff (M5)

  // Контекст филиала владельца (M5 PR-D).
  const { branches, ctx, ctxGroupIds } = await loadOwnerBranch(payload, user)

  const questions = await payload.find({
    collection: 'questions',
    sort: '-createdAt',
    limit: 200,
    depth: 0,
    pagination: false,
    where: ctxGroupIds ? { group: { in: ctxGroupIds } } : {},
    user,
    overrideAccess: false,
  })

  const groupIds = [...new Set(questions.docs.map((q) => relId(q.group)).filter((v): v is number => v != null))]
  const parentIds = [...new Set(questions.docs.map((q) => relId(q.parent)).filter((v): v is number => v != null))]

  const [groups, parents] = await Promise.all([
    groupIds.length
      ? payload
          .find({ collection: 'groups', where: { id: { in: groupIds } }, depth: 0, pagination: false, overrideAccess: true })
          .then((r) => r.docs)
      : Promise.resolve<Group[]>([]),
    parentIds.length
      ? payload
          .find({ collection: 'users', where: { id: { in: parentIds } }, depth: 0, pagination: false, overrideAccess: true })
          .then((r) => r.docs)
      : Promise.resolve<User[]>([]),
  ])
  const groupNameById = new Map(groups.map((g) => [g.id, g.name]))
  const parentById = new Map(parents.map((p) => [p.id, p]))

  // Последняя реплика каждой нитки (M4): после ответа родителя карточка должна
  // показывать свежий текст, а не только исходный вопрос. Один scoped-запрос,
  // сортировка по createdAt — последняя реплика затирает предыдущие в Map.
  const lastMessageByQuestion = new Map<number, { body: string; authorRole: 'parent' | 'coach'; createdAt: string | null }>()
  if (questions.docs.length) {
    const replies = await payload.find({
      collection: 'question-messages',
      where: { question: { in: questions.docs.map((q) => q.id) } },
      sort: 'createdAt',
      depth: 0,
      limit: 2000,
      pagination: false,
      overrideAccess: true,
    })
    for (const m of replies.docs) {
      const qid = relId(m.question)
      if (qid != null) lastMessageByQuestion.set(qid, { body: m.body, authorRole: m.authorRole, createdAt: m.createdAt ?? null })
    }
  }

  const items: QuestionItem[] = questions.docs.map((q) => {
    const parent = parentById.get(relId(q.parent) ?? -1)
    const last = lastMessageByQuestion.get(q.id) ?? null
    return {
      id: q.id,
      status: q.status,
      groupName: groupNameById.get(relId(q.group) ?? -1) ?? null,
      parentName: userLabel(parent, 'Родитель'),
      parentPhone: parent?.phone ?? null,
      body: q.body,
      createdAt: last?.createdAt ?? q.createdAt ?? null,
      lastBody: last?.body ?? null,
      lastAuthorRole: last?.authorRole ?? null,
    }
  })

  return (
    <AppShell title="Вопросы родителей" tabs={staffTabs(user)} active="questions">
      {branches && <BranchSwitcher branches={branches} current={ctx} />}
      <CoachQuestions items={items} />
    </AppShell>
  )
}

export default CoachQuestionsPage
