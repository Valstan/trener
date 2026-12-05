'use client'

import React, { useEffect, useState } from 'react'

import { RsvpResponse, rsvpKey, submitRsvp } from '@/lib/rsvp'
import { applyByKey, dropOverride, patchOverride } from '@/lib/clientSnapshot'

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
  // Список — СЕРВЕРНЫЙ (пропс); состояние хранит только оптимистичные правки:
  // отметку «увидел» и ответ по RSVP. Раньше список копировался в состояние, а
  // состояние при router.refresh() НЕ перечитывается: новые уведомления не
  // появлялись, а POST /parent/seen помечал «просмотрено» всё, что прислал сервер,
  // включая то, чего на экране не было.
  const [statusOverrides, setStatusOverrides] = useState<Record<number, Partial<InboxItem>>>({})
  const [rsvpOverrides, setRsvpOverrides] = useState<Record<string, Partial<InboxChild>>>({})
  const [pending, setPending] = useState<number | null>(null)
  const [error, setError] = useState('')

  const items = applyByKey(initial, statusOverrides, (i) => i.id).map((item) => ({
    ...item,
    children: applyByKey(item.children, rsvpOverrides, (c) => rsvpKey(item.sessionId, c.id)),
  }))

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
        setStatusOverrides((prev) => patchOverride(prev, id, { status: 'acked' }))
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
    // Ключ правки — пара «сессия × ребёнок» (канон lib/rsvp.ts): ответ по одному
    // ребёнку не должен затирать ответ по другому в той же тренировке.
    const key = rsvpKey(sessionId, childId)
    setRsvpOverrides((prev) => patchOverride(prev, key, { rsvp: response }))
    if (!(await submitRsvp(sessionId, childId, response))) {
      // Отказ сервера — записи нет: правка снимается, и на экране снова СЕРВЕРНОЕ
      // значение (раньше откат возвращал предыдущее оптимистичное — то есть
      // значение, которого в базе тоже не было).
      setRsvpOverrides((prev) => dropOverride(prev, key))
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
