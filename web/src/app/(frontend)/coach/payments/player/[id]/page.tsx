import config from '@payload-config'
import { headers as nextHeaders } from 'next/headers'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getPayload } from 'payload'
import React from 'react'

import { adminBranchId, isOwner, isPending } from '@/access/roles'
import type { Branch } from '@/payload-types'
import { parseIdParam } from '@/lib/clientInput'
import { readByIdOrNull } from '@/lib/dbRead'
import { feeForGroup, formatFee } from '@/lib/fee'
import { formatRuDate } from '@/lib/formatDate'
import { LATEST_SUBSCRIPTION_SORT, latestSubscriptionsByPlayer } from '@/lib/latestSubscription'
import { resolvePlayerBranch } from '@/lib/playerBranch'
import { sumAmounts } from '@/lib/paymentTotals'
import { relId } from '@/lib/relId'
import { STATUS_VIEW, subscriptionStatus } from '@/lib/subscriptionStatus'
import { userLabel } from '@/lib/userLabel'

import { AppShell, staffTabs } from '../../../../components/AppShell'

// История платежей одного ребёнка (M8 доводка 09.08). Журнальная модель в БД была
// с самого начала, но журнального ПРЕДСТАВЛЕНИЯ не существовало: и бухгалтер, и
// родитель видели ровно одну (последнюю) запись — «сколько заплачено за сезон» и
// «кто отметил вон ту оплату» ответа не имели.
export const dynamic = 'force-dynamic'

const PlayerPaymentsPage = async ({ params }: { params: Promise<{ id: string }> }) => {
  const payload = await getPayload({ config })
  const { user } = await payload.auth({ headers: await nextHeaders() })
  if (!user) redirect('/login')
  if (isPending(user)) redirect('/pending')
  if (!isOwner(user) && adminBranchId(user) == null) redirect('/')

  // Идентификатор — по канону (lib/clientInput.ts): положительное целое.
  const playerId = parseIdParam((await params).id)
  if (playerId == null) notFound()

  // Ребёнок — ПОД ролью (scoped read сам ограничит филиалом админа).
  // disableErrors: «нет такого ребёнка» (или он не ваш) — null (страница 404), а
  // сбой базы — исключение: раньше `.catch(() => null)` делал оба случая
  // одинаковыми, и бухгалтер при упавшей базе видел «страница не найдена».
  const player = await payload.findByID({
    collection: 'players',
    id: playerId,
    depth: 0,
    user,
    overrideAccess: false,
    disableErrors: true,
  })
  if (!player) notFound()

  // Филиал ребёнка — по общему правилу (lib/playerBranch.ts): филиал ЕГО группы,
  // иначе собственный филиал ребёнка.
  const { group, branchId } = await resolvePlayerBranch(payload, player)
  // Филиал — обогащающее чтение (подпись и цена): «филиала нет» — тихий null, а
  // сбой базы — причина в журнале (канон lib/dbRead.ts). Экран рисуется как раньше.
  const branch = branchId != null
    ? await readByIdOrNull<Branch>(
        payload,
        { collection: 'branches', id: branchId, depth: 0 },
        {
          context: { branchId },
          errorText: '[coach/payments] филиал ребёнка не прочитан — подпись и цена без филиала',
        },
      )
    : null
  const fee = feeForGroup(group?.monthlyFee, branch?.monthlyFee ?? null)

  const subs = await payload.find({
    collection: 'subscriptions',
    where: { player: { equals: playerId } },
    sort: LATEST_SUBSCRIPTION_SORT,
    limit: 500,
    depth: 0,
    pagination: false,
    user,
    overrideAccess: false,
  })

  // Имена «кто записал» — служебное чтение (G90).
  const recorderIds = [...new Set(subs.docs.map((s) => relId(s.recordedBy)).filter((v): v is number => v != null))]
  const recorders = recorderIds.length
    ? await payload.find({ collection: 'users', where: { id: { in: recorderIds } }, depth: 0, limit: 100, pagination: false, overrideAccess: true })
    : { docs: [] }
  const recorderName = new Map(recorders.docs.map((u) => [u.id, userLabel(u)]))

  const total = sumAmounts(subs.docs)
  // Актуальная запись абонемента — по канону (lib/latestSubscription.ts). Раньше
  // здесь стояло «первая строка списка» — а это актуальная запись только потому,
  // что список отсортирован по убыванию «оплачено по» (правило было написано
  // СОРТИРОВКОЙ, а не кодом).
  const latest = latestSubscriptionsByPlayer(subs.docs).get(playerId)
  const status = subscriptionStatus(latest?.paidUntil, new Date())

  return (
    <AppShell title={player.name} tabs={staffTabs(user)} active="payments" back={{ href: '/coach/payments' }}>
      <div className="card stack-sm">
        <div className="row-between" style={{ alignItems: 'baseline' }}>
          <strong>{player.name}</strong>
          <span className={STATUS_VIEW[status].cls}>{STATUS_VIEW[status].label}</span>
        </div>
        <span className="muted small">
          {group?.name ?? 'Без группы'}
          {branch ? ` · ${branch.name}` : ''}
          {fee != null ? ` · абонемент ${formatFee(fee)}` : ''}
        </span>
        <div className="big-stat">Всего оплачено: {formatFee(total)}</div>
        <span className="muted small">{subs.docs.length} записей за всё время</span>
      </div>

      <h2 className="section-title">История платежей</h2>
      {subs.docs.length === 0 ? (
        <p className="muted">Оплаты пока не отмечались.</p>
      ) : (
        <div className="stack-sm">
          {subs.docs.map((s) => (
            <article key={s.id} className="card stack-sm">
              <div className="row-between" style={{ alignItems: 'baseline' }}>
                <strong>{s.amount != null ? formatFee(s.amount) : 'сумма не указана'}</strong>
                <span className="muted small">записано {formatRuDate(s.createdAt)}</span>
              </div>
              <span className="muted small">
                Период: {s.paidFrom ? `${formatRuDate(s.paidFrom)} — ` : 'по '}
                {formatRuDate(s.paidUntil)}
              </span>
              <span className="muted small">
                Отметил: {recorderName.get(relId(s.recordedBy) ?? -1) ?? 'неизвестно (запись до аудита)'}
              </span>
              {s.note && <span className="small">{s.note}</span>}
            </article>
          ))}
        </div>
      )}

      <p className="note" style={{ marginTop: '1rem' }}>
        <Link href="/coach/payments">← Ко всем абонементам</Link>
      </p>
    </AppShell>
  )
}

export default PlayerPaymentsPage
