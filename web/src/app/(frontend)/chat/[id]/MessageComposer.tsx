'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { MAX_CHAT_MESSAGE_BODY } from '@/lib/clientText'
import { readVerdict } from '@/lib/clientWrite'

// Форма реплики в тему (M9). Отправка — по кнопке; Enter переносит строку, а не шлёт:
// на телефоне отправка по Enter обрывает сообщение на середине мысли чаще, чем помогает.
export const MessageComposer = ({ topicId }: { topicId: number }) => {
  const router = useRouter()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!body.trim()) return
    setBusy(true)
    setError('')
    try {
      const res = await fetch('/chat/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topicId, body }),
      })
      const verdict = await readVerdict<{ ok?: boolean; reason?: string }>(res)
      if (verdict.ok && verdict.body?.ok) {
        setBody('')
        router.refresh()
      } else if (verdict.body?.reason === 'closed') {
        setError('Тему закрыли, пока вы писали. Обновите страницу.')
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
    <form onSubmit={submit} className="stack-sm" style={{ marginTop: '1rem' }}>
      <textarea
        className="textarea"
        rows={3}
        maxLength={MAX_CHAT_MESSAGE_BODY}
        placeholder="Написать в тему…"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        aria-label="Текст сообщения"
      />
      <button type="submit" className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy || !body.trim()}>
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
