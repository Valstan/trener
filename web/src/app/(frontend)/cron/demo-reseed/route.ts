import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { cronSecretGuard } from '@/lib/cronSecret'
import { seedDemo } from '@/lib/demo/seedDemo'

// Cron: ночной reseed демо-филиала (D-029). Сносит и пересоздаёт содержимое
// ОДНОГО демо-филиала (isDemo: true) — детали идемпотентности/предохранителей
// см. в комментарии над seedDemo (web/src/lib/demo/seedDemo.ts).
//
// Секрет-гард (#008/#011) — канон (lib/cronSecret.ts): CRON_SECRET в env, вызов
// ТОЛЬКО заголовком x-cron-secret, без `?secret=` (аудит #057, вектор f) и со
// сравнением постоянного времени. Нет CRON_SECRET → эндпоинт ОТКЛЮЧЁН (403),
// чтобы его нельзя было дёрнуть открыто. На проде дёргается systemd-таймером с
// секретом, 03:30 MSK (вне окна RSVP-напоминаний в 09:00).
export const dynamic = 'force-dynamic'

const handle = async (req: Request): Promise<Response> => {
  const denied = cronSecretGuard(req)
  if (denied) return denied

  try {
    const payload = await getPayload({ config })
    const res = await seedDemo(payload)
    payload.logger.info(`[cron/demo-reseed] branch=${res.branchId} counts=${JSON.stringify(res.counts)}`)
    return NextResponse.json({ ok: true, ...res })
  } catch (err) {
    // Детали ошибки — только в лог (не наружу): могли бы утечь структуру данных.
    console.error('[cron/demo-reseed]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}

export const GET = handle
export const POST = handle
