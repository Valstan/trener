'use client'

import Link from 'next/link'
import React, { useEffect, useState } from 'react'

import { formatRuDateTime } from '@/lib/formatDate'
import { applyByKey, patchOverride } from '@/lib/clientSnapshot'

export type QuestionItem = {
  id: number
  status: 'new' | 'read' | 'answered'
  groupName: string | null
  parentName: string
  parentPhone: string | null
  body: string
  createdAt: string | null // время последней активности нитки (реплика или голова)
  lastBody: string | null // последняя реплика M4 (null — нитка без ответов)
  lastAuthorRole: 'parent' | 'coach' | null
}

const cardClass = (status: QuestionItem['status']): string =>
  status === 'new' ? 'card card-accent stack-sm' : status === 'answered' ? 'card card-muted stack-sm' : 'card stack-sm'

const order: Record<QuestionItem['status'], number> = { new: 0, read: 1, answered: 2 }

// Инбокс вопросов тренера. На маунте помечает new→read (тренер увидел очередь). Кнопка
// «Ответил» двигает в answered (тренер отвечает оффлайн/звонком — контакт родителя рядом).
export const CoachQuestions = ({ items: initial }: { items: QuestionItem[] }) => {
  // Список — СЕРВЕРНЫЙ (пропс). Состояние хранит только оптимистичные правки
  // статуса. Раньше список копировался в состояние, а состояние при
  // router.refresh() НЕ перечитывается: после смены контекста филиала экран
  // показывал вопросы ПРЕЖНЕГО филиала, а сервер уже помечал вопросы НОВОГО как
  // «прочитано» (POST /coach/question/:id/status) — тренер их не видел, а
  // непрочитанная очередь теряла отметку.
  const [overrides, setOverrides] = useState<Record<number, Partial<QuestionItem>>>({})
  const [busy, setBusy] = useState<number | null>(null)

  const items = applyByKey(initial, overrides, (q) => q.id)

  useEffect(() => {
    const fresh = initial.filter((q) => q.status === 'new')
    if (fresh.length) {
      Promise.all(
        fresh.map((q) =>
          fetch(`/coach/question/${q.id}/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'read' }),
          }).catch(() => {}),
        ),
      ).then(() =>
        // Локально помечаем «прочитано» только те вопросы, которых ещё нет в
        // правках: ответ тренера («Ответил») важнее отметки «открыл».
        setOverrides((prev) => {
          const next = { ...prev }
          for (const q of fresh) if (next[q.id] == null) next[q.id] = { status: 'read' }
          return next
        }),
      )
    }
  }, [initial])

  const markAnswered = async (id: number) => {
    setBusy(id)
    try {
      const res = await fetch(`/coach/question/${id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'answered' }),
      })
      const data = (await res.json()) as { ok?: boolean }
      if (res.ok && data.ok) setOverrides((prev) => patchOverride(prev, id, { status: 'answered' }))
    } catch {
      // оставляем как есть; повторный тап/перезагрузка сверят
    }
    setBusy(null)
  }

  if (items.length === 0)
    return (
      <div className="empty-state">
        <span className="ic" aria-hidden>
          💬
        </span>
        Вопросов пока нет.
      </div>
    )

  const sorted = [...items].sort((a, b) => order[a.status] - order[b.status] || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))

  return (
    <div className="stack-sm">
      {sorted.map((q) => (
        <article key={q.id} className={cardClass(q.status)}>
          <div className="row-between" style={{ alignItems: 'baseline' }}>
            <strong>
              {q.status === 'new' && <span className="dot" aria-hidden />}
              {q.parentName}
            </strong>
            <span className="muted small" style={{ whiteSpace: 'nowrap' }}>{formatRuDateTime(q.createdAt)}</span>
          </div>
          <div className="muted small">
            {q.groupName ?? 'Группа'}
            {q.parentPhone ? ` · ${q.parentPhone}` : ''}
          </div>
          <p className="pre">{q.body}</p>
          {q.lastBody && (
            <p className="pre muted" style={{ margin: 0, borderLeft: '3px solid var(--border)', paddingLeft: '0.6rem' }}>
              {q.lastAuthorRole === 'coach' ? 'Вы: ' : ''}
              {q.lastBody}
            </p>
          )}
          <div className="row-between" style={{ alignItems: 'center' }}>
            {q.status === 'answered' ? (
              <span className="success-text">✓ Отвечено</span>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ justifySelf: 'start' }}
                disabled={busy === q.id}
                onClick={() => markAnswered(q.id)}
              >
                {busy === q.id ? 'Отмечаем…' : 'Ответил'}
              </button>
            )}
            <Link href={`/coach/question/${q.id}`}>Переписка →</Link>
          </div>
        </article>
      ))}
    </div>
  )
}
