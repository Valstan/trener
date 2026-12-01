// Простейший in-memory rate limit для публичных эндпоинтов.
//
// Аудит #057 (векторы a, c, f): ни в приложении, ни в конфигурации обратного прокси
// (она вне репо) ограничения частоты не было. Последствия, которые мы закрываем здесь:
//   - почтовый релей школы как relay для произвольных адресов (request-login/register/
//     accept-invite), плюс рост login-tokens и users;
//   - бесплатная фабрика сессий на POST /demo/login;
//   - дешёвый DoS по любому тяжёлому маршруту.
//
// Сознательные ограничения решения:
//   - память процесса, не общая: при нескольких инстансах лимит умножается на число
//     инстансов (у нас один standalone-процесс, это не расходится с продом);
//   - счётчик скользящее окно, без внешнего хранилища: сброс при рестарте приемлем —
//     это защита от массового, а не от целенаправленного;
//   - ключ по IP клиента — правило читается из ЕДИНОГО места (lib/requestMeta.ts).
//
// ⚠️ Ключ лимита раньше брался из ПЕРВОГО элемента x-forwarded-for — клиентского.
// nginx в режиме $proxy_add_x_forwarded_for дописывает реальный адрес в КОНЕЦ цепочки,
// поэтому первым шёл подделанный клиентом элемент. Последствие было не «лишний запрос»,
// как здесь написано раньше, а ПОЛНЫЙ обход лимита: подставив разный
// X-Forwarded-For в каждый запрос, атакующий получал новый бакет каждый раз — и лимит
// на 4 публичных эндпоинтах не срабатывал никогда (relay почты, фабрика демо-сессий,
// неограниченный рост users/login-tokens). Теперь ключ — реальный адрес (последний
// элемент цепочки), как в журнале подписей 152-ФЗ.
//
// Класс вызывается ДО любой работы с БД и до отправки письма, чтобы ограничение
// стоило одинаково независимо от того, существует адрес или нет.

import { clientIp } from './requestMeta'

type Bucket = { count: number; firstAt: number }

const buckets = new Map<string, Bucket>()

// Периодическая чистка, иначе карта растёт бесконечно (один ключ на каждый запрошенный
// IP). Модуль выполняется один раз на процесс.
const SWEEP_INTERVAL_MS = 60_000
let lastSweep = Date.now()

const sweep = (now: number): void => {
  if (now - lastSweep < SWEEP_INTERVAL_MS) return
  lastSweep = now
  for (const [key, bucket] of buckets) {
    if (now - bucket.firstAt > 60 * 60_000) buckets.delete(key)
  }
}

/**
 * @returns true — запрос в пределах лимита (можно обрабатывать);
 *          false — лимит исчерпан, отвечайте 429.
 */
export const rateLimit = (
  req: Request,
  { name, limit, windowMs }: { name: string; limit: number; windowMs: number },
): boolean => {
  const now = Date.now()
  sweep(now)
  // Реальный адрес клиента — по общему правилу (lib/requestMeta.ts). Адрес не
  // определился (прямой заход без заголовков) — все такие запросы делят один бакет
  // 'unknown': это fail-closed (лимит срабатывает), а не fail-open.
  const key = `${name}:${clientIp(req) || 'unknown'}`
  const bucket = buckets.get(key)
  if (!bucket || now - bucket.firstAt > windowMs) {
    buckets.set(key, { count: 1, firstAt: now })
    return true
  }
  if (bucket.count >= limit) return false
  bucket.count += 1
  return true
}
