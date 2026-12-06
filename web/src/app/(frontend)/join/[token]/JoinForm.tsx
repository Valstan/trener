'use client'

import React, { useState } from 'react'

import { acceptInviteByEmail } from '@/lib/clientWrite'

// Форма приёма приглашения: родитель вводит email → /auth/accept-invite. Ответ
// нейтральный (анти-enumeration), поэтому после успешной отправки показываем
// «проверьте почту».
//
// Ответ сервера СМОТРИМ (промт КАРМАНА #1399). Раньше стоял голый
// `await fetch(...)` без проверки кода ответа, и отказ выглядел как «ссылка
// отправлена»: 429 (лимит частоты: 5 accept-invite в час) — письма не будет, а
// экран обещал; обрыв сети — запрос не ушёл, экран всё равно обещал.
export const JoinForm = ({ token }: { token: string }) => {
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    const verdict = await acceptInviteByEmail(token, email)
    if (verdict.status === 429) {
      setError('Слишком много попыток. Попробуйте позже.')
    } else if (verdict.status === 0) {
      setError('Не удалось отправить ссылку. Проверьте связь и попробуйте ещё раз.')
    } else if (!verdict.ok) {
      setError('Не удалось отправить ссылку. Попробуйте позже.')
    } else {
      // Нейтральный экран: существование приглашения по ответу не выводится.
      setSent(true)
    }
    setLoading(false)
  }

  if (sent) {
    return (
      <div className="card card-accent" style={{ marginTop: '1.5rem', textAlign: 'center' }}>
        <div aria-hidden style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>
          📬
        </div>
        <strong style={{ display: 'block', marginBottom: '0.35rem' }}>Проверьте почту</strong>
        <span className="muted small">
          Мы отправили ссылку для подтверждения на указанный email. Ссылка действует ограниченное
          время.
        </span>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="stack" style={{ marginTop: '1.5rem' }}>
      <div className="field">
        <label htmlFor="email">Ваш email</label>
        <input
          id="email"
          className="input"
          type="email"
          required
          autoFocus
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.ru"
        />
      </div>
      <button type="submit" disabled={loading} className="btn btn-primary btn-block">
        {loading ? 'Отправляем…' : 'Получить ссылку для входа'}
      </button>
      {error && (
        <p className="error-text" style={{ margin: 0, textAlign: 'center' }}>
          {error}
        </p>
      )}
    </form>
  )
}
