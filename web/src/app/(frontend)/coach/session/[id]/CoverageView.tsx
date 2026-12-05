'use client'

import React, { useCallback, useEffect, useState } from 'react'

import type { CoverageResult, CoverageScreen } from '@/lib/coverage'
import { coverageScreen, coverageVerdict } from '@/lib/coverage'
import type { RsvpSummary } from '@/lib/rsvp'
import { liveOverSnapshot } from '@/lib/clientSnapshot'

type Change = { title: string; lines: string[] } | null

// Карточка сводки явки. Показывается ВСЕГДА — и когда волны нет: родитель отвечает
// по RSVP и на planned-тренировки (у них ещё не было изменений), и тренер должен
// видеть ответы (бэклог п.7).
const RsvpCard = ({ rsvp }: { rsvp: RsvpSummary }) => (
  <div className="card stack-sm">
    <strong>Придут на тренировку</strong>
    <div style={{ display: 'flex', gap: '1.25rem', flexWrap: 'wrap', fontSize: '0.95rem' }}>
      <span>✅ придут: <strong>{rsvp.going}</strong></span>
      <span>❌ не придут: <strong>{rsvp.notGoing}</strong></span>
      <span className="muted">не ответили: {rsvp.noResponse}</span>
    </div>
  </div>
)

// Coverage «N из M» с лайв-опросом (тренер смотрит, как капают подтверждения).
export const CoverageView = ({
  sessionId,
  status,
  change,
  initial,
}: {
  sessionId: number
  status: string
  change: Change
  initial: CoverageResult
}) => {
  // Покрытие — СЕРВЕРНЫЙ снимок (пропс) + живой опрос. Раньше снимок копировался в
  // состояние на первом рендере, а состояние при router.refresh() не перечитывается
  // (поведение прежнее: живой опрос всё равно приводит цифры к актуальным за 15 с).
  const [live, setLive] = useState<CoverageResult | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const cov = liveOverSnapshot(live, initial)

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const res = await fetch(`/coach/coverage?sessionId=${sessionId}`)
      const data = (await res.json()) as { ok?: boolean } & CoverageResult
      if (res.ok && data.ok)
        setLive({ wave: data.wave, summary: data.summary, unreachable: data.unreachable, rsvp: data.rsvp })
    } catch (err) {
      // Не молча: без этого отсутствие живого эндпоинта было не видно НИКОМУ —
      // экран стоял на старых цифрах и выглядел живым (промт КАРМАНА #523).
      console.warn('[coverage] живое обновление не пришло — оставляем прежние данные', err)
    }
    setRefreshing(false)
  }, [sessionId])

  // Лайв-обновление: экран показывает и сводку явки (она меняется, когда родители
  // отвечают), поэтому опрос нужен и у planned-сессии — раньше там нечего было
  // опрашивать, потому что экран показывал только «Подтверждать нечего».
  useEffect(() => {
    const t = setInterval(refresh, 15000)
    return () => clearInterval(t)
  }, [refresh])

  // Что показывать: блок подтверждений — только при волне, сводку явки — всегда.
  const screen: CoverageScreen = coverageScreen(cov.wave)

  if (!cov.wave) {
    return (
      <div className="stack">
        <div className="card stack-sm">
          <strong style={{ fontSize: '1.1rem' }}>Подтверждать нечего</strong>
          <span className="muted">Сессия запланирована и не менялась — уведомлений не было.</span>
        </div>
        {screen.showRsvp && <RsvpCard rsvp={cov.rsvp} />}
      </div>
    )
  }

  const { summary, unreachable, rsvp } = cov
  const pct = summary.total ? Math.round((100 * summary.acked) / summary.total) : 0
  const allDone = summary.total > 0 && summary.acked === summary.total
  const verdict = coverageVerdict(summary)

  return (
    <div className="stack">
      <h1 className="page-title" style={{ marginBottom: 0 }}>
        {status === 'cancelled' ? 'Отмена тренировки' : 'Изменение тренировки'}
      </h1>
      {change && (
        <div className="card stack-sm">
          <strong>{change.title}</strong>
          <ul className="list-reset">
            {change.lines.map((l, i) => (
              <li key={i}>{l}</li>
            ))}
          </ul>
        </div>
      )}

      <div className={allDone ? 'card card-accent stack-sm' : 'card stack-sm'}>
        <div className="big-stat">
          Приняли {summary.acked} из {summary.total}
          {allDone ? ' ✅' : ''}
        </div>
        <div className="progress">
          <i style={{ width: `${pct}%` }} />
        </div>
        <div className="muted small">
          {summary.seen} открыли без подтверждения · {summary.delivered} не открывали{' '}
          <button
            type="button"
            onClick={refresh}
            disabled={refreshing}
            style={{ marginLeft: '0.5rem', background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', padding: 0 }}
          >
            {refreshing ? 'обновляю…' : '↻ обновить'}
          </button>
        </div>
      </div>

      {screen.showRsvp && <RsvpCard rsvp={rsvp} />}

      {unreachable > 0 && (
        <div className="card stack-sm" style={{ borderColor: 'var(--danger-border)', background: 'var(--danger-soft)' }}>
          <strong>⚠️ Недостижимы: {unreachable}</strong>
          <span className="muted small">
            детей в группе без привязанного аккаунта родителя — уведомление до них не дошло. Заведите
            родителя через приглашение, иначе он узнает об изменении только при заходе.
          </span>
        </div>
      )}

      {verdict === 'pending' ? (
        <div className="stack-sm">
          <strong>Не подтвердили — напомните:</strong>
          {summary.pending.map((e) => (
            <div key={e.parentId} className={e.status === 'delivered' ? 'pending-row cold' : 'pending-row'}>
              <span>
                {e.parentName}
                {e.childNames.length > 0 && <span className="muted"> · {e.childNames.join(', ')}</span>}
              </span>
              <span className="muted" style={{ whiteSpace: 'nowrap' }}>
                {e.status === 'delivered' ? 'не открыл' : 'открыл, молчит'}
              </span>
            </div>
          ))}
        </div>
      ) : verdict === 'done' ? (
        <p className="success-text">Все подтвердили — отлично.</p>
      ) : (
        <p className="error-text">
          Уведомление не ушло никому — в волне нет получателей. Проверьте состав группы и
          привязку родителей.
        </p>
      )}
    </div>
  )
}
