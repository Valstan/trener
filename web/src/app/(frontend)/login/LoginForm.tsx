'use client'

import React, { useState } from 'react'

import { registerByEmail, requestLoginLink } from '@/lib/clientWrite'

// Вход по email: два режима — magic-link (ссылка на почту, по умолчанию) и пароль
// (для тех, кто задал постоянный пароль в «Аккаунте»). Переключаются ссылкой.
//
// magic-link: ответ сервера всегда одинаков (анти-enumeration) → нейтральный экран.
// пароль: неверные данные → generic-ошибка (существование email не раскрываем).
type Mode = 'link' | 'password' | 'register'

export const LoginForm = ({ initialMode = 'link' }: { initialMode?: Mode }) => {
  // Режим — по канону (lib/clientSnapshot.ts): значение по умолчанию приходит с
  // сервера (?mode=register с лендинга), а состояние хранит только ВЫБОР
  // пользователя. Раньше режим копировался в состояние на первом рендере.
  const [chosenMode, setChosenMode] = useState<Mode | null>(null)
  const mode = chosenMode ?? initialMode
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // Ссылка для входа — по канону (lib/clientWrite.ts): отправка и ВЕРДИКТ
  // сервера в одном месте.
  //
  // Ответ сервера СМОТРИМ (промт КАРМАНА #1399). Раньше стоял голый
  // `await fetch(...)` без проверки кода ответа, и любой отказ выглядел как
  // «письмо отправлено»: 429 (лимит частоты: 5 запросов на 15 минут / на час) —
  // письма не будет, а экран обещал; обрыв сети — запрос не ушёл, экран всё
  // равно обещал.
  //
  // Anti-enumeration сохранён: на ЛЮБОЙ ответ сервера по 2xx показывается
  // нейтральный экран («проверьте почту») — существование адреса по ответу не
  // выводится. Наружу выходит только то, что и так не зависит от адреса:
  // лимит частоты (считается по адресу клиента) и отказ самого сервера.
  const requestLink = async () => {
    const verdict =
      mode === 'register' ? await registerByEmail(email) : await requestLoginLink(email)
    if (verdict.status === 429) {
      setError('Слишком много попыток. Попробуйте позже.')
      return
    }
    if (verdict.status === 0) {
      setError('Не удалось отправить письмо. Проверьте связь и попробуйте ещё раз.')
      return
    }
    if (!verdict.ok) {
      setError('Не удалось отправить письмо. Попробуйте позже.')
      return
    }
    setSent(true)
  }

  const passwordLogin = async () => {
    try {
      const res = await fetch('/auth/password-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; redirect?: string }
      if (res.ok && data.ok) {
        window.location.href = data.redirect || '/'
        return
      }
      setError('Неверный логин, email или пароль.')
    } catch {
      setError('Не удалось войти. Попробуйте ещё раз.')
    }
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setLoading(true)
    if (mode === 'link' || mode === 'register') await requestLink()
    else await passwordLogin()
    setLoading(false)
  }

  if (sent) {
    return (
      <div className="card card-accent" style={{ marginTop: '1.5rem', textAlign: 'center' }}>
        <div aria-hidden style={{ fontSize: '2rem', marginBottom: '0.5rem' }}>
          📬
        </div>
        <strong style={{ display: 'block', marginBottom: '0.35rem' }}>Проверьте почту</strong>
        <span style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
          Мы отправили ссылку подтверждения, если адрес указан корректно. Ссылка действует ограниченное время.
        </span>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="stack" style={{ marginTop: '1.5rem' }}>
      <div className="field">
        <label htmlFor="email">{mode === 'password' ? 'Логин ребёнка или email' : 'Email'}</label>
        <input
          id="email"
          className="input"
          type={mode === 'password' ? 'text' : 'email'}
          required
          autoFocus
          autoComplete={mode === 'password' ? 'username' : 'email'}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder={mode === 'password' ? 'login или you@example.ru' : 'you@example.ru'}
        />
      </div>

      {mode === 'password' && (
        <div className="field">
          <label htmlFor="login-password">Пароль</label>
          <input
            id="login-password"
            className="input"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
      )}

      <button type="submit" disabled={loading} className="btn btn-primary btn-block">
        {loading
          ? mode === 'link' || mode === 'register'
            ? 'Отправляем…'
            : 'Входим…'
          : mode === 'register'
            ? 'Зарегистрироваться по email'
            : mode === 'link'
            ? 'Получить ссылку для входа'
            : 'Войти'}
      </button>

      {error && (
        <p className="error-text" style={{ margin: 0, textAlign: 'center' }}>
          {error}
        </p>
      )}

      <button
        type="button"
        className="btn btn-ghost btn-block"
        onClick={() => {
          setChosenMode(mode === 'link' ? 'password' : 'link')
          setError('')
        }}
      >
        {mode === 'link' ? 'Войти по паролю' : 'Войти по ссылке на email'}
      </button>
      {mode !== 'register' && <button type="button" className="btn btn-ghost btn-block" onClick={() => { setChosenMode('register'); setError('') }}>Создать новый аккаунт</button>}
      {mode === 'register' && <button type="button" className="btn btn-ghost btn-block" onClick={() => setChosenMode('link')}>У меня уже есть аккаунт</button>}
    </form>
  )
}
