// КАНОН «клиентская запись — вердикт сервера» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО. Запись из браузера (POST/PATCH/PUT/DELETE) — это ЗАПИСЬ, а не фоновая
// отметка. Сервер отказывает по делу, и отказ приходит КОДОМ ОТВЕТА: 400 (плохой
// ввод), 401/403 (нет прав), 404 (нет записи), 409 (гонка), 429 (лимит частоты),
// 500 (сбой). Если клиент код ответа НЕ смотрит, запись, которой нет, выглядит
// как запись, которая есть.
//
// Что из этого получалось (промт КАРМАНА #1399):
//
//   • «Проверьте почту» — а письма нет. /auth/request-login и /auth/accept-invite
//     отвечают 429, когда исчерпан лимит частоты (5 запросов на 15 минут и на час),
//     и клиент этот код не смотрел: экран обещал ссылку, которой не будет.
//   • Смена контекста филиала молча не работала. POST /coach/branch отвечает 401
//     (смена доступна только владельцу сети) и 500 (сбой), а экран перерисовывался
//     в любом случае: владелец видел данные ПРЕЖНЕГО филиала, решив, что это
//     данные нового.
//   • Пятнадцать копий правила «показать причину отказа»: тело ответа читалось
//     вручную, а причина доставалась как `data.error || …`, `data.error ?? …` и
//     `data?.error ?? …` — три формы одного правила, и две разные формы разбора
//     тела (`res.json()` и `res.json().catch(() => null)`). Расходились они и по
//     главному: пустая причина в форме с `??` показывалась как ПУСТОЙ текст
//     (пользователь не видел отказа вовсе), а в форме с `||` — как свой текст.
//
// ЧТО ТЕПЕРЬ ОДНО МЕСТО:
//
//   • readVerdict — прочитать вердикт ответа (код + причина + тело);
//   • submitJson — отправить запись и узнать вердикт (обрыв сети — тоже отказ);
//   • обёртки эндпоинтов, где отказ терялся молча (см. ниже).
//
// Модуль безопасен для клиента ('use client'): серверных импортов и файловой
// системы в нём нет.
//
// Гейт против возврата копии и против потери вердикта — lib/clientWrite.gates.test.ts.

/** Вердикт сервера по клиентской записи. */
export type WriteVerdict<T = unknown> = {
  /** 2xx — сервер принял запись. */
  ok: boolean
  /** Код ответа сервера; 0 — ответа не было вовсе (сеть/исключение). */
  status: number
  /**
   * Причина отказа из тела ответа ({ error: '…' }).
   * null — сервер причины не прислал (или прислал пустую: пустая причина — это
   * НЕТ причины, а не «показать пользователю пустоту»).
   */
  reason: string | null
  /** Разобранное тело ответа; null — тела нет или оно не JSON. */
  body: T | null
}

/**
 * Прочитать вердикт ответа сервера.
 *
 * Тело ответа разбирается ОДИН раз и отдаётся в `body`: читать тело ответа
 * второй раз уже нельзя — кто читает, тот и владеет разбором.
 */
export const readVerdict = async <T = unknown>(res: Response): Promise<WriteVerdict<T>> => {
  let body: T | null = null
  try {
    body = (await res.json()) as T
  } catch {
    // Тело может быть не JSON (пустой ответ, HTML-заглушка прокси). Это НЕ
    // отказ: вердикт определяется кодом ответа, а причина просто отсутствует.
    body = null
  }
  const raw = (body as { error?: unknown } | null)?.error
  const reason = typeof raw === 'string' && raw.trim() !== '' ? raw : null
  return { ok: res.ok, status: res.status, reason, body }
}

/**
 * Отправить запись и узнать вердикт сервера.
 *
 * Обрыв сети или исключение — такой же отказ: записи нет. Вызывающий обязан
 * откатить оптимистичное состояние и показать пользователю отказ — иначе UI
 * будет врать, что запись сохранена.
 */
const submitJson = async <T = unknown>(
  url: string,
  body: unknown,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'POST',
): Promise<WriteVerdict<T>> => {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return await readVerdict<T>(res)
  } catch {
    // Сеть/исключение — такой же отказ: ответ не получен, запись не сделана.
    return { ok: false, status: 0, reason: null, body: null }
  }
}

/**
 * Контекст филиала владельца (POST /coach/branch).
 *
 * Отказ здесь стоит 401 (смена доступна только владельцу сети) и 500 (сбой) —
 * и оба прежде выглядели как «переключили»: экран перерисовывался, а данные
 * оставались от прежнего филиала.
 */
export const submitBranchContext = (branchId: number | null): Promise<WriteVerdict> =>
  submitJson('/coach/branch', { branchId })

/** Ссылка для входа по email (POST /auth/request-login). */
export const requestLoginLink = (email: string): Promise<WriteVerdict> =>
  submitJson('/auth/request-login', { email })

/** Саморегистрация по email (POST /auth/register). */
export const registerByEmail = (email: string): Promise<WriteVerdict> =>
  submitJson('/auth/register', { email })

/** Приглашение родителя по join-ссылке (POST /auth/accept-invite). */
export const acceptInviteByEmail = (token: string, email: string): Promise<WriteVerdict> =>
  submitJson('/auth/accept-invite', { token, email })
