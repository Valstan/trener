'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { MAX_PAYMENT_NOTE } from '@/lib/clientText'
import { serverChoice } from '@/lib/clientSnapshot'
import { readVerdict } from '@/lib/clientWrite'
import { formatRuShortDate } from '@/lib/formatDate'

// Форма записи оплаты (M8): ребёнок + «оплачено по» (+ с, сумма, заметка).
// Продление = новая запись; таблица ниже показывает актуальное состояние.
//
// Сумма подставляется из цены абонемента группы/филиала — администратор вбивает
// одно и то же число по сто раз в месяц, и это ровно та рутина, из-за которой
// таблицу ведут в тетрадке, а не в приложении.
export const PaymentForm = ({
  players,
}: {
  players: { id: number; name: string; fee: number | null }[]
}) => {
  const router = useRouter()
  // Ребёнок и сумма — по канону (lib/clientSnapshot.ts): выбор по умолчанию и цена
  // приходят С СЕРВЕРА и следуют за ним. Раньше и то, и другое жили в состоянии:
  //   • выбранный ребёнок замерзал на первом рендере — после смены контекста
  //     филиала (router.refresh()) форма показывала ребёнка нового филиала, а
  //     отправляла ребёнка ПРЕЖНЕГО ⇒ запись оплаты попадала в чужой филиал
  //     (для владельца сети серверный гейт это не останавливает);
  //   • сумма бралась из цены ПЕРВОГО ребёнка списка, а не выбранного.
  const [chosenPlayerId, setChosenPlayerId] = useState<number | null>(null)
  const playerId = serverChoice(chosenPlayerId, players) ?? -1
  const feeOf = (id: number): number | null => players.find((p) => p.id === id)?.fee ?? null
  // Ручная правка суммы (null — сумма не задана, берётся цена выбранного ребёнка).
  const [amountEdit, setAmountEdit] = useState<string | null>(null)
  const amount = amountEdit ?? (feeOf(playerId) != null ? String(feeOf(playerId)) : '')
  const [paidFrom, setPaidFrom] = useState('')
  const [paidUntil, setPaidUntil] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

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
        body: JSON.stringify({
          playerId,
          paidUntil,
          paidFrom: paidFrom || undefined,
          amount: amount ? Number(amount) : undefined,
          note: note || undefined,
        }),
      })
      const verdict = await readVerdict<{ ok?: boolean }>(res)
      if (verdict.ok && verdict.body?.ok) {
        const name = players.find((p) => p.id === playerId)?.name ?? 'ребёнок'
        setPaidFrom('')
        setPaidUntil('')
        // Сумма возвращается к цене выбранного ребёнка (как было) — но теперь она
        // СЛЕДУЕТ за серверной ценой, а не хранит её копию.
        setAmountEdit(null)
        setNote('')
        // Подтверждение НЕ исчезает по таймеру: «мигнуло и пропало» не отвечает
        // на вопрос «я точно записал Иванова или отвлёкся?».
        setDone(`${name} — оплачено по ${formatRuShortDate(paidUntil)}`)
        router.refresh()
      } else {
        // Серверные причины («Оплачено с» позже, сумма) показываем как есть —
        // по канону (lib/clientWrite.ts).
        setError(verdict.reason ?? 'Не удалось сохранить. Попробуйте ещё раз.')
      }
    } catch {
      setError('Не удалось сохранить. Попробуйте ещё раз.')
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="stack-sm card">
      <div className="field">
        <label htmlFor="pay-player">Ребёнок</label>
        <select
          id="pay-player"
          className="select"
          value={playerId}
          onChange={(e) => {
            const id = Number(e.target.value)
            setChosenPlayerId(id)
            // Смена ребёнка подставляет цену ЕГО группы, но не затирает сумму,
            // которую администратор уже поправил руками.
            const prevFee = feeOf(playerId)
            const shown = amountEdit ?? (prevFee != null ? String(prevFee) : '')
            if (shown === '' || shown === String(prevFee ?? '')) setAmountEdit(null)
          }}
        >
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="pay-from">Оплачено с (необязательно)</label>
        <input id="pay-from" className="input" type="date" value={paidFrom} onChange={(e) => setPaidFrom(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="pay-until">Оплачено по</label>
        <input id="pay-until" className="input" type="date" value={paidUntil} onChange={(e) => setPaidUntil(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="pay-amount">Сумма, ₽ (необязательно)</label>
        <input
          id="pay-amount"
          className="input"
          type="number"
          min={0}
          placeholder="например, 2500"
          value={amount}
          onChange={(e) => setAmountEdit(e.target.value)}
        />
      </div>
      <input
        className="input"
        type="text"
        maxLength={MAX_PAYMENT_NOTE}
        placeholder="Заметка (необязательно)"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button type="submit" className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy}>
        {busy ? 'Сохраняем…' : 'Записать оплату'}
      </button>
      {done && <span className="success-text">✓ Записано: {done}</span>}
      {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
    </form>
  )
}
