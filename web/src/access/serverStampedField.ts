import type { FieldAccess } from 'payload'

// КАНОН «поле-штамп ставит сервер» (ADR-0011: одно правило — одно место).
//
// ПРАВИЛО. Есть поля, значение которых СЧИТЫВАЕТ сервер — из других данных или по
// событию — и по которым потом сверяют:
//
//   • `training-sessions.changedAt` / `changedFields` / `prevStartDate` /
//     `prevLocation` — снимок волны изменения (hooks/trackSessionChange.ts):
//     coverage считает уведомления, у которых `notification.changedAt ==
//     session.changedAt`, а текст родителю «было → стало» собирается из prev*;
//   • `training-sessions.rsvpReminderSentAt` — метка дедупа cron-напоминаний;
//   • `subscriptions.recordedBy` — «кто отметил оплату» (журнал оплат);
//   • `subscriptions.branch` — денорм «филиал на момент оплаты»: по нему
//     read-скоуп админа филиала отдаёт запись («{ branch: { equals: branch } }»);
//   • `announcements.author` — автор объявления: по замыслу «текущий пользователь
//     на создании, НЕ из клиента» (так и написано в collections/Announcements.ts).
//
// Такое поле клиент переписывать НЕ должен: значение из тела запроса шло мимо
// сервера и меняло смысл данных, которые потом сверяют.
//
// ЧТО БЫЛО (дефект, найден при разведке 05.12, промт КАРМАНА #1310).
//
// 1. ВОЛНА. У полей diff-трекинга не было write-защиты: `access` у них объявлен
//    ТОЛЬКО на чтение (`read: adminOrStaffField`), а на запись — ничего. Значит
//    `PATCH /api/training-sessions/:id {"changedAt": "<любое>"}` тренером своей
//    группы (у него `access.update` = adminOrCoachOwnGroup) проходил и писался в
//    базу. Хук `trackSessionChange` на такую правку не реагирует: значимых полей
//    (startDate/endDate/location/status) не менялось → волна не поднималась →
//    метка волны оставалась клиентской.
//
//    Последствие — самое дорогое в продукте: coverage «приняли N из M» (ядро
//    корректности M2, kickoff §6) сверяет уведомления с `session.changedAt`.
//    Сдвинутая метка ⇒ ни одно уведомление не попадает в текущую волну ⇒ на
//    экране тренера «Приняли 0 из 0» и «Уведомление не ушло никому — в волне
//    нет получателей», а у родителей лежат НЕПРИНЯТЫЕ уведомления. Очередь
//    «непринятого» (первичный гарант доведения) при этом жива, и ack по ней
//    засчитывается — просто мимо волны. Вдобавок `prevStartDate`/`prevLocation`
//    (текст «было → стало» родителю) можно было подделать тем же PATCH'ем.
//
// 2. ДЕДУП CRON. `rsvpReminderSentAt` — метка «напоминание по этой тренировке
//    уже уходило». Её можно было снять (повторные напоминания) или поставить
//    (напоминание не уйдёт вовсе) — тем же PATCH'ем.
//
// 3. ЖУРНАЛ ОПЛАТ. У `subscriptions.recordedBy` и `subscriptions.branch` тоже не
//    было write-защиты, а хук `stampSubscription` заполнял их только «если пусто»
//    (`data.recordedBy == null`, `data.branch == null`) — то есть присланное
//    клиентом значение ПОБЕЖДАЛО. А коллекция `subscriptions` — единственная,
//    где персонал пишет через REST: `access.create` у админа филиала отдаёт
//    Where, а на создании Where не фильтрует (G211) ⇒ `POST /api/subscriptions`
//    с любыми `branch`/`recordedBy` проходил.
//
//    Последствия: «кто записал оплату» — поле, добавленное именно затем, чтобы
//    владелец мог ответить «кто и когда отметил эту оплату», — называло
//    произвольного человека; а денорм «филиал на момент оплаты» позволял
//    приписать платёж чужому филиалу — он попадал в read-скоуп этого филиала
//    (`{ branch: { equals: branch } }`) и в его историю платежей.
//
// КАК СДЕЛАНО. Защита — на уровне ПОЛЯ: `access.create`/`access.update` у таких
// полей возвращают false. Payload проверяет field-access на фазе beforeValidate
// (payload/dist/fields/hooks/beforeValidate/promise.js:220-231) и при отказе
// ВЫРЕЗАЕТ присланное значение из data (`delete siblingData[field.name]`).
// Значение, которое хук допишет в data ПОЗЖЕ этой проверки (beforeChange),
// доходит до записи как есть — тот же приём, что у поля `demoGuest`
// (hooks/demoGuestLimit.ts). Поэтому серверный штамп и защита совместимы:
// клиентское значение срезается, серверное — доходит.
//
// Штампы в хуках при этом стали АВТОРИТЕТНЫМИ (как `contentHash` в
// hooks/guardLegalDocument.ts): сервер перетирает присланное значение, а не
// «заполняет, только если пусто».
//
// ГРАНИЦА. Не всякое поле, которое ставит сервер, — штамп. `publishedAt`
// объявления — момент публикации: сервер подставляет «сейчас», но это не
// значение, по которому что-то сверяют, и намеренная отметка «опубликовано
// вчера» (так работает сид) — не подделка. Поле-штамп — то, по которому
// ПОТОМ сверяют (волна, дедуп, авторство, атрибуция филиала).
//
// ДЕМО-МАРКЕР (`demoGuest`) — тот же механизм (сервер ставит, клиент не пишет),
// поэтому он читает тот же канон: раньше литерал `{ create: () => false,
// update: () => false }` стоял в тринадцати конфигах коллекций своей копией.
// Поведение прежнее — предикат возвращает то же `false`, что и литерал.
//
// Гейт на возврат копии/снятия защиты — access/serverStampedField.gates.test.ts.

/**
 * Поле-штамп: клиентский ввод отбрасывается, значение считает сервер.
 *
 * Ставится в `access` поля рядом с `read`:
 * `access: { read: ..., create: serverStampedField, update: serverStampedField }`.
 */
export const serverStampedField: FieldAccess = () => false

/**
 * Реестр полей, которые ставит сервер: коллекция → поля.
 *
 * Список — ОДИН, и гейт сверяет его с конфигами коллекций в обе стороны:
 * поле из реестра — заперто и заперто КАНОНОМ (не своей копией правила), а
 * поле, запертое каноном, — в реестре.
 */
export const SERVER_STAMPED_FIELDS = {
  announcements: ['author', 'demoGuest'],
  'chat-messages': ['demoGuest'],
  'chat-topics': ['demoGuest'],
  groups: ['demoGuest'],
  'match-comments': ['demoGuest'],
  matches: ['demoGuest'],
  'payment-messages': ['demoGuest'],
  'payment-threads': ['demoGuest'],
  players: ['demoGuest'],
  questions: ['demoGuest'],
  'question-messages': ['demoGuest'],
  subscriptions: ['branch', 'demoGuest', 'recordedBy'],
  'training-sessions': [
    'changedAt',
    'changedFields',
    'demoGuest',
    'prevLocation',
    'prevStartDate',
    'rsvpReminderSentAt',
  ],
  users: ['requestedRole'],
} as const satisfies Record<string, readonly string[]>
