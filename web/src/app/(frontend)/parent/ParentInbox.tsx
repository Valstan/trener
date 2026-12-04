'use client'

import React, { useEffect, useState } from 'react'

import { RsvpResponse, submitRsvp } from '@/lib/rsvp'

type InboxChild = { id: number; name: string; rsvp: RsvpResponse | null }

export type InboxItem = {
  id: number
  sessionId: number
  type: 'changed' | 'cancelled'
  status: 'delivered' | 'seen' | 'acked' | 'superseded'
  title: string
  lines: string[]
  children: InboxChild[]
}

// In-app очередь непринятых: подсветка непринятых + кнопка «Вижу» (ack). На открытии
// помечаем delivered→seen (POST /parent/seen, на маунте — не на prefetch). ack
// оптимистично флипает карточку, не перезагружая страницу.
export const ParentInbox = ({ items: initial }: { items: InboxItem[] }) => {
  const [items, setItems] = useState<InboxItem[]>(initial)
  const [pending, setPending] = useState<number | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (initial.some((i) => i.status === 'delivered')) {
      fetch('/parent/seen', { method: 'POST' }).catch(() => {})
    }
  }, [initial])

  const unacked = items.filter((i) => i.status !== 'acked').length

  const ack = async (id: number) => {
    setPending(id)
    setError('')
    try {
      const res = await fetch('/parent/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationId: id }),
      })
      const data = (await res.json()) as { ok?: boolean; reason?: string }
      if (res.ok && data.ok) {
        setItems((prev) => prev.map((i) => (i.id === id ? { ...i, status: 'acked' } : i)))
      } else if (data.reason === 'stale') {
        setError('Это изменение устарело — обновите страницу.')
      } else {
        setError('Не удалось подтвердить. Попробуйте ещё раз.')
      }
    } catch {
      setError('Не удалось подтвердить. Попробуйте ещё раз.')
    }
    setPending(null)
  }

  // RSVP «придём / не придём» по (session × ребёнок). Оптимистично, 1 тап.
  //
  // Отправка — по канону (lib/rsvp.ts, submitRsvp), и ответ сервера СМОТРИМ.
  // Раньше здесь стоял голый `await fetch(...)` без проверки кода ответа: родитель
  // видел «Придём» даже когда сервер отказал — 400 (тренировка уже не из группы
  // ребёнка, например после перевода ребёнка в другую группу), 403 (ребёнок не
  // этот), 404, 401, 500 (гонка двух параллельных тапов — маршрут прямо
  // документирует «родитель ретраит»). Ответ терялся молча: у тренера на
  // coverage-экране ребёнок оставался «не ответил», а родитель повторно не
  // отвечал — UI показывал, что ответ уже есть.
  //
  // Теперь отказ сервера откатывает выбор и показывает ошибку — ровно как на
  // карточке тренировки (RsvpButtons): одно правило на двух экранах.
  const setRsvp = async (sessionId: number, childId: number, response: RsvpResponse) => {
    // Прежний ответ по этому ребёнку — чтобы откатить выбор при отказе сервера.
    const previous =
      items.find((i) => i.sessionId === sessionId)?.children.find((c) => c.id === childId)?.rsvp ?? null
    setItems((prev) =>
      prev.map((i) =>
        i.sessionId === sessionId
          ? { ...i, children: i.children.map((c) => (c.id === childId ? { ...c, rsvp: response } : c)) }
          : i,
      ),
    )
    if (!(await submitRsvp(sessionId, childId, response))) {
      setItems((prev) =>
        prev.map((i) =>
          i.sessionId === sessionId
            ? { ...i, children: i.children.map((c) => (c.id === childId ? { ...c, rsvp: previous } : c)) }
            : i,
        ),
      )
      setError('Не удалось сохранить ответ — попробуйте ещё раз.')
    }
  }

  if (items.length === 0) {
    return (
      <div className="empty-state">
        <span className="ic" aria-hidden>
          ✅
        </span>
        Изменений в расписании нет — всё подтверждено.
      </div>
    )
  }

  return (
    <div className="stack">
      {unacked > 0 && (
        <div className="muted small">
          Не подтверждено: <strong style={{ color: 'var(--fg)' }}>{unacked}</strong>
        </div>
      )}
      {items.map((i) => {
        const acked = i.status === 'acked'
        return (
          <article key={i.id} className={acked ? 'card stack-sm' : 'card card-accent stack-sm'}>
            <strong style={{ fontSize: '1.05rem' }}>{i.title}</strong>
            <ul className="list-reset">
              {i.lines.map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>

            {i.type === 'cancelled'
              ? i.children.length > 0 && (
                  <div className="muted small">{i.children.length === 1 ? 'Ребёнок: ' : 'Дети: '}
                  {i.children.map((c) => c.name).join(', ')}</div>
                )
              : i.children.length > 0 && (
                  <div className="stack-sm">
                    <span className="muted small">Придёте на тренировку?</span>
                    {i.children.map((c) => (
                      <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                        <span style={{ flex: '1 1 auto', minWidth: 0 }}>{c.name}</span>
                        <div className="seg">
                          <button
                            type="button"
                            className={c.rsvp === 'going' ? 'seg-btn on' : 'seg-btn'}
                            onClick={() => setRsvp(i.sessionId, c.id, 'going')}
                          >
                            Придём
                          </button>
                          <button
                            type="button"
                            className={c.rsvp === 'not_going' ? 'seg-btn on-neg' : 'seg-btn'}
                            onClick={() => setRsvp(i.sessionId, c.id, 'not_going')}
                          >
                            Не придём
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

            {acked ? (
              <span className="success-text">✓ Подтверждено</span>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                style={{ justifySelf: 'start' }}
                disabled={pending === i.id}
                onClick={() => ack(i.id)}
              >
                {pending === i.id ? 'Отправляем…' : 'Вижу'}
              </button>
            )}
          </article>
        )
      })}
      {error && <p className="error-text">{error}</p>}
    </div>
  )
}
