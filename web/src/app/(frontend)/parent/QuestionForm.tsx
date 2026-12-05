'use client'

import React, { useState } from 'react'

import { MAX_QUESTION_BODY } from '@/lib/clientText'
import { serverChoice } from '@/lib/clientSnapshot'

type GroupOption = { id: number; name: string }

// «Вопрос тренеру» (M3-PR11, суррогат чата). Родитель выбирает группу (своих детей) и
// пишет одно сообщение → тренер видит в инбоксе. Двусторонняя переписка — M4.
export const QuestionForm = ({ groups }: { groups: GroupOption[] }) => {
  // Выбор группы — по канону (lib/clientSnapshot.ts): значение по умолчанию — из
  // серверного списка, а не замороженная копия (список детей меняется, когда ребёнка
  // переводят в другую группу).
  const [chosenGroupId, setChosenGroupId] = useState<number | null>(null)
  const groupId = serverChoice(chosenGroupId, groups) ?? -1
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  if (groups.length === 0) return null

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!body.trim()) {
      setError('Напишите вопрос.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/parent/question', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId, body: body.trim() }),
      })
      const data = (await res.json()) as { ok?: boolean; error?: string }
      if (res.ok && data.ok) {
        setBody('')
        setDone(true)
        setTimeout(() => setDone(false), 3000)
      } else {
        // Сервер мог прислать осмысленный текст (например, лимит демо D-029).
        setError(data.error || 'Не удалось отправить. Попробуйте ещё раз.')
      }
    } catch {
      setError('Не удалось отправить. Попробуйте ещё раз.')
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="stack-sm card">
      {done && <p className="success-text" style={{ margin: 0 }}>✓ Отправлено тренеру</p>}
      {groups.length > 1 && (
        <div className="field">
          <label htmlFor="q-group">Группа</label>
          <select id="q-group" className="select" value={groupId} onChange={(e) => setChosenGroupId(Number(e.target.value))}>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <textarea
        className="textarea"
        placeholder="Ваш вопрос тренеру"
        maxLength={MAX_QUESTION_BODY}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <button type="submit" className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy}>
        {busy ? 'Отправляем…' : 'Отправить'}
      </button>
      {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
    </form>
  )
}
