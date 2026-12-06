'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { MAX_PAYMENT_MESSAGE_BODY } from '@/lib/clientText'
import { readVerdict } from '@/lib/clientWrite'

export const PaymentMessageForm = ({ threadId, branchId }: { threadId?: number; branchId?: number }) => {
  const router = useRouter()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <form className="stack-sm" onSubmit={async (event) => {
    event.preventDefault(); if (!body.trim()) return; setBusy(true); setError('')
    const res = await fetch('/payment-chat/message', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ threadId, branchId, body }) })
    // Причина отказа — по канону (lib/clientWrite.ts): сервер мог прислать
    // осмысленный текст (например, лимит демо D-029).
    const verdict = await readVerdict(res)
    if (verdict.ok) { setBody(''); router.refresh() } else setError(verdict.reason ?? 'Не удалось отправить. Попробуйте ещё раз.')
    setBusy(false)
  }}><textarea className="textarea" value={body} maxLength={MAX_PAYMENT_MESSAGE_BODY} onChange={(event) => setBody(event.target.value)} placeholder="Сообщение по оплате" /><button className="btn btn-primary" disabled={busy}>{busy ? 'Отправляем…' : 'Отправить'}</button>{error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}</form>
}
