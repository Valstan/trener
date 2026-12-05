'use client'

import React, { useState } from 'react'

import { RsvpResponse, submitRsvp } from '@/lib/rsvp'
import { applyByKey, dropOverride, patchOverride } from '@/lib/clientSnapshot'

// Кнопки «Придём / Не придём» по каждому ребёнку на карточке тренировки.
// Тот же POST /parent/rsvp, что в карточке уведомления (ParentInbox) — upsert по
// (session × player), повторный тап меняет ответ. Оптимистичное локальное состояние;
// при ошибке откатываем и просим повторить.
//
// Отправка — по канону (lib/rsvp.ts, submitRsvp): правило «отправить ответ и
// посмотреть ответ сервера» одно на оба экрана. Раньше вызов fetch жил здесь
// отдельно от карточки уведомления, и копии разошлись (см. описание канона).
type ChildRow = { id: number; name: string; rsvp: 'going' | 'not_going' | null }

export const RsvpButtons = ({
  sessionId,
  childRows,
}: {
  sessionId: number
  childRows: ChildRow[]
}) => {
  // Строки — СЕРВЕРНЫЕ (пропс); состояние хранит только оптимистичный ответ.
  // Раньше строки копировались в состояние и не перечитывались при
  // router.refresh(): ответы родителя по другим тренировкам на экране не
  // появлялись, а список детей оставался прежним.
  const [overrides, setOverrides] = useState<Record<number, Partial<ChildRow>>>({})
  const [error, setError] = useState(false)

  const rows = applyByKey(childRows, overrides, (r) => r.id)

  const setRsvp = async (playerId: number, response: RsvpResponse) => {
    setOverrides((prev) => patchOverride(prev, playerId, { rsvp: response }))
    setError(false)
    // Ответ сервера смотрим: отказ (400/403/404/500 или сеть) — откатываем
    // оптимистичное состояние и просим повторить. Иначе родитель видел бы
    // «Придём» там, где записи нет. Откат возвращает СЕРВЕРНОЕ значение —
    // прежнего ответа в базе тоже нет.
    if (!(await submitRsvp(sessionId, playerId, response))) {
      setOverrides((prev) => dropOverride(prev, playerId))
      setError(true)
    }
  }

  if (!rows.length) return null

  return (
    <div className="stack-sm">
      <span className="muted small">Придёте на тренировку?</span>
      <span className="football-only muted small" aria-hidden>
        ⚽ «Придём» — выходим в старте · 🪑 «Не придём» — сегодня на скамейке
      </span>
      {rows.map((c) => (
        <div
          key={c.id}
          style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}
        >
          <span style={{ flex: '1 1 auto', minWidth: 0 }}>{c.name}</span>
          <div className="seg">
            <button
              type="button"
              className={c.rsvp === 'going' ? 'seg-btn on' : 'seg-btn'}
              onClick={() => setRsvp(c.id, 'going')}
            >
              Придём
            </button>
            <button
              type="button"
              className={c.rsvp === 'not_going' ? 'seg-btn on-neg' : 'seg-btn'}
              onClick={() => setRsvp(c.id, 'not_going')}
            >
              Не придём
            </button>
          </div>
        </div>
      ))}
      {error && <span className="muted small">Не удалось сохранить — попробуйте ещё раз.</span>}
    </div>
  )
}
