'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { serverChoice } from '@/lib/clientSnapshot'
import { readVerdict } from '@/lib/clientWrite'
import { formatRuShortDate } from '@/lib/formatDate'

// «Записать оплату» прямо в нити диалога — главный UX-разрыв денежного контура:
// бухгалтер читает «я оплатил 2500 вчера», видит статус ребёнка тут же, а чтобы
// отметить оплату — уходил на /coach/payments и искал ребёнка в общем списке.
export const QuickPayment = ({
  players,
}: {
  players: { id: number; name: string; fee: number | null }[]
}) => {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  // Ребёнок и сумма — по канону (lib/clientSnapshot.ts): значение по умолчанию и цена
  // приходят с сервера и следуют за ним (выбор замерзал на первом рендере ⇒ после
  // router.refresh() отправлялся id ребёнка, которого на экране уже не было).
  const [chosenPlayerId, setChosenPlayerId] = useState<number | null>(null)
  const playerId = serverChoice(chosenPlayerId, players) ?? -1
  const feeOf = (id: number): number | null => players.find((c) => c.id === id)?.fee ?? null
  // Ручная правка суммы (null — сумма не задана, берётся цена выбранного ребёнка).
  const [amountEdit, setAmountEdit] = useState<string | null>(null)
  const amount = amountEdit ?? (feeOf(playerId) != null ? String(feeOf(playerId)) : '')
  const [paidUntil, setPaidUntil] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  if (!players.length) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!paidUntil) {
      setError('Укажите дату «оплачено по».')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/coach/payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, paidUntil, amount: amount ? Number(amount) : undefined }),
      })
      const verdict = await readVerdict<{ ok?: boolean }>(res)
      if (verdict.ok && verdict.body?.ok) {
        const name = players.find((c) => c.id === playerId)?.name ?? 'ребёнок'
        setDone(`${name} — оплачено по ${formatRuShortDate(paidUntil)}`)
        setPaidUntil('')
        router.refresh()
      } else {
        setError(verdict.reason ?? 'Не удалось сохранить. Попробуйте ещё раз.')
      }
    } catch {
      setError('Не удалось сохранить. Попробуйте ещё раз.')
    }
    setBusy(false)
  }

  if (!open) {
    return (
      <button type="button" className="btn" style={{ justifySelf: 'start' }} onClick={() => setOpen(true)}>
        💳 Записать оплату
      </button>
    )
  }

  return (
    <form onSubmit={submit} className="card stack-sm">
      <strong className="small">Записать оплату</strong>
      <select className="select" value={playerId} onChange={(e) => {
        const id = Number(e.target.value)
        setChosenPlayerId(id)
        // Смена ребёнка — цена ЕГО группы (как было).
        setAmountEdit(null)
      }}>
        {players.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <label className="field">
        <span>Оплачено по</span>
        <input className="input" type="date" value={paidUntil} onChange={(e) => setPaidUntil(e.target.value)} />
      </label>
      <label className="field">
        <span>Сумма, ₽</span>
        <input className="input" type="number" min={0} value={amount} onChange={(e) => setAmountEdit(e.target.value)} />
      </label>
      <div className="row" style={{ gap: '0.5rem' }}>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Сохраняем…' : 'Записать'}
        </button>
        <button type="button" className="btn" onClick={() => setOpen(false)}>
          Свернуть
        </button>
      </div>
      {done && <span className="success-text">✓ Записано: {done}</span>}
      {error && <span className="error-text">{error}</span>}
    </form>
  )
}
