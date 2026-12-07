import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { getPayload } from 'payload'

import { adminBranchId, isOwner, isPending } from '@/access/roles'
import { authorLabel } from '@/lib/authorName'
import { parseIdParam } from '@/lib/clientInput'
import { feeForGroup, formatFee } from '@/lib/fee'
import { formatRuShortDate } from '@/lib/formatDate'
import { LATEST_SUBSCRIPTION_SORT, latestSubscriptionsByPlayer } from '@/lib/latestSubscription'
import { ownChildrenWhere } from '@/lib/ownChildren'
import { relId } from '@/lib/relId'
import { relObject } from '@/lib/relObject'
import { userLabel } from '@/lib/userLabel'
import { AppShell, staffTabs } from '../../../components/AppShell'
import { PaymentMessageForm } from '../../../components/PaymentMessageForm'
import { QuickPayment } from './QuickPayment'

export const dynamic = 'force-dynamic'
const fmt = (value?: string | null) => (value ? formatRuShortDate(value) : 'нет оплаты')

const Page = async ({ params }: { params: Promise<{ id: string }> }) => {
  const payload = await getPayload({ config }); const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user) redirect('/login'); if (isPending(user)) redirect('/pending')
  // Админ филиала — тоже бухгалтерия (scoped read ограничит его нитями филиала).
  if (!isOwner(user) && adminBranchId(user) == null) redirect('/home')
  // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
  // Раньше проверки не было вовсе: `Number('abc')` = NaN уходил в findByID, и
  // страница зависела от того, как база отреагирует на мусорный id.
  const id = parseIdParam((await params).id)
  if (id == null) notFound()
  // disableErrors: «нет такого диалога» (или он не ваш) — null (страница 404), а
  // сбой базы — исключение: раньше `.catch(() => null)` делал оба случая
  // одинаковыми, и бухгалтер при упавшей базе видел «страница не найдена».
  const thread = await payload.findByID({ collection: 'payment-threads', id, depth: 1, user, overrideAccess: false, disableErrors: true })
  if (!thread) notFound()
  const [children, messages] = await Promise.all([
    // Правило «чьи это дети» — канон (lib/ownChildren.ts): дети родителя, чей это диалог.
    payload.find({ collection: 'players', where: ownChildrenWhere(relId(thread.parent)), depth: 1, limit: 100, overrideAccess: true }),
    payload.find({ collection: 'payment-messages', where: { thread: { equals: id } }, sort: 'createdAt', depth: 0, limit: 5000, user, overrideAccess: false }),
  ])
  // Актуальная запись абонемента по ребёнку — по канону (lib/latestSubscription.ts):
  // раньше правило жило здесь своей строкой («первая запись в списке, отсортированном
  // по убыванию „оплачено по“») — то есть оно пряталось в СОРТИРОВКЕ, а не в коде.
  // Сортировка — тоже канон (LATEST_SUBSCRIPTION_SORT).
  const subscriptions = await payload.find({ collection: 'subscriptions', where: { player: { in: children.docs.map((child) => child.id) } }, sort: LATEST_SUBSCRIPTION_SORT, depth: 0, limit: 1000, overrideAccess: true })
  const latest = latestSubscriptionsByPlayer(subscriptions.docs)
  // Подпись родителя — по канону (lib/userLabel.ts): имя, а если имени нет — почта.
  // Раньше здесь стояло `thread.parent.name` — запасного варианта не было вовсе, и
  // родитель без имени (у `users.name` нет ни обязательности, ни проверки) показывался
  // ПУСТОЙ подписью, тогда как в шести других местах тот же человек показывался почтой.
  // Заполненная связь — по канону (lib/relObject.ts): свой разбор
  // `x && typeof x === 'object'` стоял здесь в трёх местах.
  const parentObj = relObject<{ name?: string | null; email?: string | null }>(thread.parent)
  const parentName = userLabel(parentObj, 'Родитель')
  const branchObj = relObject<{ name?: string | null; monthlyFee?: number | null }>(thread.branch)
  const branchName = branchObj?.name ?? 'Филиал'
  // Цена абонемента для быстрой записи оплаты: группа → филиал (тот же lib/fee).
  const quickChildren = children.docs.map((child) => {
    const group = relObject<{ monthlyFee?: number | null }>(child.group)
    return { id: child.id, name: child.name, fee: feeForGroup(group?.monthlyFee, branchObj?.monthlyFee ?? null) }
  })
  // Суммы на экране — по канону денег (lib/fee.ts, formatFee). Раньше сумма
  // последнего платежа печаталась вручную («последний платёж 2500 ₽»), тогда как
  // все остальные денежные суммы на экранах шли через канон («2 500 ₽»).
  return <AppShell title={parentName} tabs={staffTabs(user)} active="payments" back={{ href: '/coach/payment-chats' }}>
    <div className="card stack-sm"><strong>{parentName}</strong><span className="muted small">{branchName}</span>{children.docs.map((child) => { const subscription = latest.get(child.id); const group = relObject<{ name?: string | null }>(child.group); return <div className="row-between small" key={child.id}><span>{child.name} · {group?.name ?? 'Группа ещё не назначена'}</span><span>оплачено по {fmt(subscription?.paidUntil)}{subscription?.amount != null ? ` · последний платёж ${formatFee(subscription.amount)}` : ''}</span></div> })}</div>
    <div style={{ marginTop: '0.75rem' }}><QuickPayment players={quickChildren} /></div>
    <div className="stack-sm" style={{ marginTop: '1rem' }}>{messages.docs.map((message) => <div className={message.authorRole === 'staff' ? 'card card-accent' : 'card'} key={message.id}><strong className="small">{authorLabel(message.authorName, message.authorRole === 'staff' ? 'Бухгалтерия школы' : 'Родитель')}</strong><p style={{ whiteSpace: 'pre-wrap' }}>{message.body}</p></div>)}<PaymentMessageForm threadId={id} /></div>
  </AppShell>
}
export default Page
