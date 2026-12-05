import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { redirect } from 'next/navigation'
import { getPayload } from 'payload'

import { isParent, isPending } from '@/access/roles'
import { authorLabel } from '@/lib/authorName'
import { parentBranchIds } from '@/lib/paymentBranch'
import { relId } from '@/lib/relId'
import { requireConsentPage } from '@/lib/consentGate'

import { AppShell, PARENT_TABS } from '../../components/AppShell'
import { PaymentMessageForm } from '../../components/PaymentMessageForm'

export const dynamic = 'force-dynamic'

const ParentPaymentChat = async () => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user) redirect('/login')
  if (isPending(user)) redirect('/pending')
  if (!isParent(user)) redirect('/home')
  // 152-ФЗ: родитель без записанного согласия не видит данные ребёнка
  // (аудит #057 (c); раньше гейт стоял только на /parent).
  await requireConsentPage(payload, user)
  // Филиалы платёжных диалогов — из общего резолва (lib/paymentBranch.ts), того же,
  // что проверяет маршрут отправки: раньше страница и маршрут считали филиал по
  // разным правилам, и ребёнок без группы получал форму, которая давала 403.
  const branchIds = await parentBranchIds(payload, user.id)
  const [branches, threads] = await Promise.all([
    payload.find({ collection: 'branches', where: { id: { in: branchIds } }, depth: 0, limit: 100, overrideAccess: true }),
    payload.find({ collection: 'payment-threads', sort: '-lastMessageAt', depth: 0, limit: 100, user, overrideAccess: false }),
  ])
  const threadByBranch = new Map(threads.docs.map((t) => [relId(t.branch), t]))
  return <AppShell title="Связь с бухгалтерией" tabs={PARENT_TABS} active="payments" back={{ href: '/parent/payments' }}><div className="stack-sm">{branches.docs.map(async (branch) => {
    const thread = threadByBranch.get(branch.id)
    const messages = thread ? await payload.find({ collection: 'payment-messages', where: { thread: { equals: thread.id } }, sort: 'createdAt', depth: 0, limit: 1000, user, overrideAccess: false }) : null
    return <details className="card" key={branch.id} open={branches.docs.length === 1}><summary><strong>{branch.name}</strong></summary><div className="stack-sm" style={{ marginTop: '1rem' }}>{messages?.docs.map((message) => <div key={message.id} className={message.authorRole === 'staff' ? 'card card-accent' : 'card'}><strong className="small">{authorLabel(message.authorName, message.authorRole === 'staff' ? 'Бухгалтерия школы' : 'Родитель')}</strong><p style={{ whiteSpace: 'pre-wrap' }}>{message.body}</p></div>)}<PaymentMessageForm threadId={thread?.id} branchId={branch.id} /></div></details>
  })}</div></AppShell>
}

export default ParentPaymentChat
