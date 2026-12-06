'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { MAX_REPLY_BODY } from '@/lib/clientText'
import { readVerdict } from '@/lib/clientWrite'

// Форма реплики в нитке чата M4 (общая для тренера и родителя — различается только
// action-эндпоинт). Status-машина формы как у composer'ов; на успехе router.refresh —
// SSR-нитка перерисуется со свежим сообщением.
export const ReplyForm = ({ action, placeholder }: { action: string; placeholder: string }) => {
  const router = useRouter()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = body.trim()
    if (!text) {
      setError('Напишите сообщение.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const res = await fetch(action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: text }),
      })
      const verdict = await readVerdict<{ ok?: boolean }>(res)
      if (verdict.ok && verdict.body?.ok) {
        setBody('')
        router.refresh()
      } else {
        // Причина отказа — по канону (lib/clientWrite.ts): сервер мог прислать
        // осмысленный текст (например, лимит демо D-029).
        setError(verdict.reason ?? 'Не удалось отправить. Попробуйте ещё раз.')
      }
    } catch {
      setError('Не удалось отправить. Попробуйте ещё раз.')
    }
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="stack-sm">
      <textarea
        className="textarea"
        placeholder={placeholder}
        maxLength={MAX_REPLY_BODY}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <button type="submit" className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy}>
        {busy ? 'Отправляем…' : 'Отправить'}
      </button>
      {error && (
        <p className="error-text" style={{ margin: 0 }}>
          {error}
        </p>
      )}
    </form>
  )
}
