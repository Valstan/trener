import type { Payload } from 'payload'

import { isParent } from '@/access/roles'
import { countActiveConsents } from '@/lib/consent'
import { readByIdOrNull } from '@/lib/dbRead'

import type { User } from '@/payload-types'

import { pushAllowedByConsent } from './consent'
import type { PushMessage } from './message'

export type PushOutcome = 'ok' | 'failed' | 'skipped'

type VapidConfig = { publicKey: string; privateKey: string; subject: string }

// VAPID-конфиг из env (один на iOS+Android, kickoff §2). Пусто → пуш отключён.
// Публичный ключ совпадает с NEXT_PUBLIC_* (тот уходит в клиент для subscribe).
const getVapidConfig = (): VapidConfig | null => {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@trener.example.ru'
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject }
}

// 404/410 от push-сервиса = подписка мертва (отписались / протухла, особенно iOS).
// Такую запись Devices удаляем (dead-letter), прочие ошибки — счётчик failureCount.
export const isDeadSubscription = (statusCode: number | undefined): boolean =>
  statusCode === 404 || statusCode === 410

// Best-effort пуш всем устройствам пользователя. НЕ источник корректности (её держат
// in-app очередь + coverage); поэтому всё в try/catch, возвращаем сводный результат
// для диагностики (Notifications.pushResult). Реальная доставка iOS/Android — по HTTPS.
export const sendPushToUser = async (
  payload: Payload,
  userId: number,
  message: PushMessage,
): Promise<PushOutcome> => {
  const vapid = getVapidConfig()
  if (!vapid) return 'skipped'

  // Демо-пуш чужому телефону = инцидент (D-029/#133). Belt+suspenders: подписки
  // демо-юзеру и так не создаются (push/subscribe отвечает 403), но проверяем
  // здесь тоже — на случай устаревших/ручных записей Devices.
  // Гонка с удалением юзера: findByID кидает NotFound, а «сбой базы» — другое
  // исключение; ловим явно, иначе полез бы наверх как 'failed' вместо тихого
  // 'skipped' (аккаунт удалили между постановкой пуша и отправкой).
  //
  // Читаем через канон (lib/dbRead.ts): «пользователя нет» — null без журнала,
  // СБОЙ БАЗЫ — причина в журнале. Раньше `.catch(() => null)` делал оба случая
  // одинаковыми: доставка молча пропускалась, и по журналу было не видно, что
  // пуш не ушёл из-за упавшей базы, а не из-за отсутствия устройств.
  const target = await readByIdOrNull<User>(
    payload,
    { collection: 'users', id: userId },
    {
      context: { userId },
      errorText: '[push] адресат не прочитан — доставка пропущена',
    },
  )
  if (!target || target.demo) return 'skipped'

  // 152-ФЗ: после отзыва согласия обработка ПДн ребёнка прекращается (аудит #057 (f)).
  // Раньше здесь стоял только демо-фильтр, и родитель после отзыва продолжал получать
  // пуши о тренировках ребёнка. Считаем согласия ОДИН раз на адресата — четыре
  // вызывающих пути дёргали это параллельно, лишние выборки в БД не нужны.
  const consentsCount = isParent(target)
    ? await countActiveConsents(payload, target.id)
    : Number.POSITIVE_INFINITY
  if (!pushAllowedByConsent({ parent: isParent(target), consentsCount })) {
    payload.logger.info(
      { userId: target.id },
      '[push] адресат-родитель без активного согласия — доставка пропущена',
    )
    return 'skipped'
  }

  const devices = await payload.find({
    collection: 'devices',
    where: { user: { equals: userId } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  })
  if (!devices.docs.length) return 'skipped'

  // Динамический импорт: web-push — node-only (crypto), грузим лениво при отправке.
  const webpush = (await import('web-push')).default
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey)
  const body = JSON.stringify(message)
  // urgency из сообщения (изменения расписания — high, kickoff §2); TTL сутки —
  // пуш о сегодняшнем событии, доставленный через день, только путает.
  const options = { urgency: message.urgency ?? 'normal', TTL: 86400 } as const

  let anyOk = false
  for (const d of devices.docs) {
    const subscription = { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }
    try {
      await webpush.sendNotification(subscription, body, options)
      anyOk = true
      // Диагностика доставки НЕ глотается молча: счётчик ошибок и метка последней
      // успешной отправки — единственный след, по которому видно «подписка не работает,
      // а мы не знали». Раньше здесь стояло `.catch(() => {})` — сбой записи не попадал
      // ни в один лог, и устройство молча переставало быть наблюдаемым.
      await payload
        .update({
          collection: 'devices',
          id: d.id,
          data: { lastSuccessAt: new Date().toISOString(), failureCount: 0 },
          overrideAccess: true,
        })
        .catch((err) => {
          payload.logger.error(
            { err, deviceId: d.id, userId },
            '[push] отметка об успешной отправке не записана',
          )
        })
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode
      // ПРИЧИНА сбоя отправки — в журнал (ADR-0011: ошибка не глотается молча).
      //
      // Раньше исходная ошибка отправки не попадала НИ В ОДИН лог: её глотал этот
      // catch, и следом оставался только счётчик failureCount. Итог: «подписка не
      // работает, а мы не знали» — по журналу нельзя было отличить 401 от VAPID,
      // 400 «битая подписка», 429 от сервиса и сетевой таймаут. Теперь причина видна.
      // Счётчик ошибок, dead-letter и результат доставки — прежние.
      if (isDeadSubscription(statusCode)) {
        // Мёртвая подписка (404/410) — это не сбой доставки, а штатная чистка:
        // устройство удаляется. Но и причина видна: 404/410 от сервиса означает
        // «подписка отвалилась» (отписались или протухла, особенно iOS).
        payload.logger.warn(
          { err, deviceId: d.id, userId, statusCode },
          '[push] подписка мертва — устройство удаляется',
        )
        // И если удаление не прошло, это тоже видно: иначе мёртвый адрес остаётся в
        // Devices и обстреливается КАЖДЫМ пушем (бесконечный цикл отказа, который по
        // журналу не читается).
        await payload
          .delete({ collection: 'devices', id: d.id, overrideAccess: true })
          .catch((delErr) => {
            payload.logger.error(
              { err: delErr, deviceId: d.id, userId, statusCode },
              '[push] мёртвая подписка не удалена — будет повторяться при каждой отправке',
            )
          })
      } else {
        payload.logger.error(
          { err, deviceId: d.id, userId, statusCode },
          '[push] отправка не удалась',
        )
        await payload
          .update({
            collection: 'devices',
            id: d.id,
            data: { failureCount: (d.failureCount ?? 0) + 1 },
            overrideAccess: true,
          })
          .catch((countErr) => {
            payload.logger.error(
              { err: countErr, deviceId: d.id, userId },
              '[push] счётчик ошибок подписки не записан',
            )
          })
      }
    }
  }
  return anyOk ? 'ok' : 'failed'
}
