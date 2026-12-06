'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { MAX_COMMENT_BODY } from '@/lib/clientText'
import { readVerdict } from '@/lib/clientWrite'

export const MatchCommentForm = ({ matchId }: { matchId: number }) => {
  const router = useRouter()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  return <form className="stack-sm card" onSubmit={async (event) => {
    event.preventDefault()
    if (!body.trim()) return
    setBusy(true); setError('')
    const response = await fetch('/match/comment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ matchId, body }) })
    const verdict = await readVerdict(response)
    // Причина отказа — по канону (lib/clientWrite.ts): сервер мог прислать
    // осмысленный текст (например, лимит демо D-029).
    if (verdict.ok) { setBody(''); router.refresh() } else setError(verdict.reason ?? 'Не удалось отправить комментарий.')
    setBusy(false)
  }}>
    <label htmlFor="match-comment"><strong>Оставить комментарий</strong></label>
    <textarea id="match-comment" className="textarea" maxLength={MAX_COMMENT_BODY} rows={3} value={body} onChange={(event) => setBody(event.target.value)} />
    <button className="btn btn-primary" disabled={busy || !body.trim()} type="submit">{busy ? 'Отправляем…' : 'Отправить'}</button>
    {error && <p className="error-text">{error}</p>}
  </form>
}
