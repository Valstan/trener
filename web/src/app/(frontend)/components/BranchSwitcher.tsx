'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { submitBranchContext } from '@/lib/clientWrite'

// Селектор контекста филиала (только владелец, M5 PR-D). POST /coach/branch
// пишет httpOnly-cookie → refresh перечитывает серверные страницы в новом
// контексте. «Все филиалы» = сброс cookie.
//
// Ответ сервера СМОТРИМ (промт КАРМАНА #1399). Раньше стоял голый
// `await fetch(...)` без проверки кода ответа, и отказ выглядел как переключение:
// маршрут отвечает 401 (смена доступна только владельцу сети) и 500 (сбой), а
// экран всё равно перерисовывался — владелец видел данные ПРЕЖНЕГО филиала,
// решив, что это данные нового. Теперь отказ назван и показан.
export const BranchSwitcher = ({
  branches,
  current,
}: {
  branches: { id: number; name: string }[]
  current: number | null
}) => {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const change = async (value: string) => {
    setBusy(true)
    setError('')
    const verdict = await submitBranchContext(value ? Number(value) : null)
    if (verdict.ok) {
      router.refresh()
    } else {
      // Контекст не сменился — говорим об этом прямо, а не перерисовываем
      // экран, чтобы владелец не принял прежние данные за новые.
      setError('Не удалось переключить филиал. Попробуйте ещё раз.')
    }
    setBusy(false)
  }

  return (
    <div className="field" style={{ marginBottom: '0.75rem' }}>
      <label htmlFor="branch-ctx" className="muted small">
        🏢 Филиал
      </label>
      <select
        id="branch-ctx"
        className="select"
        value={current ?? ''}
        disabled={busy}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">Все филиалы</option>
        {branches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </select>
      {error && (
        <p className="error-text" style={{ margin: '0.35rem 0 0', fontSize: '0.85rem' }}>
          {error}
        </p>
      )}
    </div>
  )
}
