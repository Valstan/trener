import { NextResponse } from 'next/server'

import { timingSafeEqualStr } from './timingSafeEqualStr'

// КАНОН «секрет-гард крон-эндпоинта» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО: крон-эндпоинт выполняется ТОЛЬКО по заголовку `x-cron-secret`, значение
// которого совпадает с `CRON_SECRET` из env.
//
//   • нет `CRON_SECRET` в env → эндпоинт ВЫКЛЮЧЕН (403, reason 'disabled') —
//     чтобы его нельзя было дёрнуть открыто;
//   • заголовка нет или секрет неверный → 401;
//   • `?secret=` в query-строке НЕ принимается (аудит #057, вектор f): секрет в
//     query оседает в access-логе прокси, истории браузера и Referer;
//   • сравнение — постоянного времени (аудит #057, вектор a).
//
// ПОЧЕМУ отдельный канон. Правило было написано в ДВУХ крон-эндпоинтах
// (`app/(frontend)/cron/rsvp-reminders/route.ts` и `.../cron/demo-reseed/route.ts`)
// — код был побайтно одинаков, а ДОКУМЕНТАЦИЯ разошлась:
//
//   • в rsvp-маршруте: «Ветка `?secret=` удалена (аудит #057, вектор f): секрет в
//     query-строке попадает в access-лог прокси…»;
//   • в demo-reseed: «вызов с ?secret= или заголовком x-cron-secret».
//
// Копия разошлась с кодом именно в том, что оператору важнее всего: ветки
// `?secret=` в коде НЕТ ни там, ни там (и никогда не было в demo-reseed), а
// комментарий предлагал её использовать. Оператор, идущий по комментарию,
// кладёт секрет в query-строку — ровно та утечка, которую аудит #057 (вектор f)
// закрыл в rsvp-маршруте. `docs/cron.md` говорил правильно («Шлём заголовком
// (не `?secret=`)»); врал код.
//
// Значит копия правила — не только повтор, но и носитель ложной документации.
// Теперь правило объявлено ОДИН раз, и «как звать крон» не может разойтись между
// эндпоинтами: заголовок, отключение, коды 403/401 и сравнение constant-time
// описаны здесь.
//
// Гейт против возврата копии — lib/cronSecret.gates.test.ts:
//   • `process.env.CRON_SECRET` читается ТОЛЬКО здесь (в prod-коде web/src);
//   • `?secret=` не принимается — регресс на разошедшуюся документацию.
//
// Форма ответа совпадает с прежней: 403 → `{ ok: false, reason: 'disabled' }`,
// 401 → `{ ok: false }`. Внешнее поведение не меняется.
export const cronSecretGuard = (req: Request): NextResponse | null => {
  const secret = process.env.CRON_SECRET
  if (!secret) return NextResponse.json({ ok: false, reason: 'disabled' }, { status: 403 })
  const provided = req.headers.get('x-cron-secret')
  if (!provided || !timingSafeEqualStr(provided, secret)) {
    return NextResponse.json({ ok: false }, { status: 401 })
  }
  return null
}
