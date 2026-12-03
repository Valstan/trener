// КАНОН «границы текста клиента» (ADR-0011: одна реализация правила, читают все).
//
// Правило «какой текст клиента можно записать в поле и какой у него предел» было
// написано в ТРЁХ слоях проекта, и в каждом — по-своему:
//
//   • КОЛЛЕКЦИЯ (`collections/*.ts`) — `maxLength` на поле. Это единственный слой,
//     где граница была объявлена осмысленно;
//   • КЛИЕНТСКАЯ ФОРМА (`'use client'`) — `maxLength={…}` на <input>/<textarea>.
//     Число продублировано литералом;
//   • МАРШРУТ (`app/**/route.ts`) — либо НИЧЕГО не проверял, либо обрезал тихо.
//
// Расхождение между слоями было не косметическим:
//
//   1. ТИХОЕ УСЕЧЕНИЕ (8 мест). Текст обрезался по лимиту МОЛЧА: `body.trim().slice(0, 2000)`.
//     Отправитель видел «отправлено», получатель — обрезанный текст. Хвост
//     сообщения исчезал без единого слова: ни автору, ни адресату, ни в журнал.
//     Так работали: комментарий к матчу, сообщение по оплате, ответ в вопросе
//     (тренерский и родительский), заявка ребёнка (имя ребёнка и родителя),
//     заметка об оплате, приглашение сотрудника, а также текст тренировки
//     (место/заметка) и текст чата (тема/сообщение) — там лимит стоял в
//     `lib/sessionInput.ts` и `lib/chatInput.ts`.
//
//   2. НЕТ ГРАНИЦЫ (6 полей). Объявление (заголовок/текст), вопрос тренеру,
//     матч (соперник/место/заметка) — маршрут проверял только «непусто».
//     Слишком длинный текст доходил до `payload.create` и ловился ВАЛИДАЦИЕЙ
//     Payload: `ValidationError` со статусом 400 и внутренним текстом на
//     английском («The following field is invalid: …»). Клиентский мусор
//     выглядел как «ошибка сервера», а не как «плохой ввод».
//
//   3. ОДИН И ТОТ ЖЕ ВВОД — РАЗНЫЕ ОТВЕТЫ. Один и тот же слишком длинный текст
//     в маршруте с усечением давал 200 «отправлено» (текст испорчен), а в
//     маршруте без проверки — 400 с текстом Payload. Класс тот же, что закрыт
//     в промтах КАРМАНА #965 (мусорный id) и #1032 (счёт матча): клиентский
//     мусор должен выглядеть как 400 «плохой ввод», а не как «получилось»
//     или как «ошибка сервера».
//
// Теперь правило одно — здесь. Читают его все три слоя:
//
//   • граница — ИМЯ в этом файле (число живёт в одном месте, а не в трёх);
//   • маршрут — `parseClientText` (или `requiredClientText`): не строка /
//     пусто / длиннее границы → 400 «плохой ввод»;
//   • коллекция — `maxLength: MAX_…` (то же число);
//   • клиентская форма — `maxLength={MAX_…}` (то же число).
//
// ЧТО НЕ МЕНЯЕТСЯ. Для ВАЛИДНОГО ввода поведение прежнее: те же значения
// границ (140/2000/1000/120/200/500/100), те же поля, те же ответы.
// Клиентская форма и раньше не давала ввести больше границы (`maxLength` на
// <input>/<textarea> браузер не пропускает), поэтому через интерфейс изменить
// нечего — изменился только ответ на прямой запрос в обход формы.
//
// ЧТО ИЗМЕНИЛОСЬ (дефекты, а не «на вкус»):
//
//   • слишком длинный текст — ВЕЗДЕ 400 «плохой ввод» с понятным текстом,
//     вместо тихого усечения (8 мест) или внутреннего текста Payload (6 полей);
//   • имя пользователя длиннее границы снимка больше не ломает отправку
//     сообщения: снимок имени автора — копия для показа, и она обрезается по
//     своей границе (см. `clipText`). Раньше `users.name` был без границы, а
//     снимок имени автора — с границей 120: имя длиннее 120 (например, из
//     профиля VK) делало создание сообщения в чате, комментария к матчу и
//     сообщения по оплате НЕВОЗМОЖНЫМ — запись падала на валидации поля.
//
// Гейт на возврат копии правила — lib/clientText.gates.test.ts.

// ── Границы текста ────────────────────────────────────────────────────────────
//
// Каждое число — граница ОДНОГО поля. Читают её: коллекция (maxLength),
// маршрут (parseClientText) и клиентская форма (maxLength).

/** Объявление: заголовок (collections/Announcements.ts). */
export const MAX_ANNOUNCEMENT_TITLE = 140
/** Объявление: текст (collections/Announcements.ts). */
export const MAX_ANNOUNCEMENT_BODY = 2000
/** Вопрос тренеру: текст (collections/Questions.ts). */
export const MAX_QUESTION_BODY = 1000
/** Ответ в вопросе: текст (collections/QuestionMessages.ts). */
export const MAX_REPLY_BODY = 1000
/** Матч: соперник (collections/Matches.ts). */
export const MAX_MATCH_OPPONENT = 120
/** Матч: место проведения (collections/Matches.ts). */
export const MAX_MATCH_LOCATION = 200
/** Матч: заметка (collections/Matches.ts). */
export const MAX_MATCH_NOTE = 500
/** Комментарий к матчу: текст (collections/MatchComments.ts). */
export const MAX_COMMENT_BODY = 2000
/** Сообщение по оплате: текст (collections/PaymentThreads.ts). */
export const MAX_PAYMENT_MESSAGE_BODY = 2000
/** Запись об оплате: заметка (collections/Subscriptions.ts). */
export const MAX_PAYMENT_NOTE = 200
/** Тренировка: место проведения (collections/TrainingSessions.ts). */
export const MAX_SESSION_LOCATION = 200
/** Тренировка: заметка (collections/TrainingSessions.ts). */
export const MAX_SESSION_NOTE = 500
/** Тема чата: название (collections/ChatTopics.ts). */
export const MAX_CHAT_TOPIC_TITLE = 120
/** Сообщение в чате: текст (collections/ChatMessages.ts). */
export const MAX_CHAT_MESSAGE_BODY = 2000
/**
 * Имя пользователя (users.name) и снимок имени автора (chat-messages/match-comments/
 * payment-threads: authorName).
 *
 * Границы ОДНИ И ТЕ ЖЕ намеренно: снимок — копия имени для показа, и он обязан
 * вмещать оригинал. Пока имя пользователя было без границы, а снимок — с
 * границей 120, длинное имя ломало отправку сообщений (см. шапку файла).
 */
export const MAX_USER_NAME = 120
/** Ребёнок: имя и фамилия (collections/Players.ts). */
export const MAX_PLAYER_NAME = 100
/** Заявка на регистрацию ребёнка: имя ребёнка (collections/ChildRegistrations.ts). */
export const MAX_CHILD_NAME = 120
/** Заявка на регистрацию ребёнка: имя родителя (collections/ChildRegistrations.ts). */
export const MAX_PARENT_NAME = 120

// ── Правило ───────────────────────────────────────────────────────────────────

/** Причина, по которой клиентский текст не подошёл. */
export type ClientTextProblem = 'not-a-string' | 'empty' | 'too-long'

/** Результат разбора клиентского текста. */
export type ClientText =
  | { ok: true; value: string }
  | { ok: false; problem: ClientTextProblem; max: number }

/**
 * Разбор клиентского текста: обрезать края и проверить границу.
 *
 * @param value что пришло от клиента
 * @param max граница поля (одна из констант выше)
 * @returns `{ ok: true, value }` — текст пригоден; `{ ok: false, problem }` — нет.
 *   Причина важна вызывающему: «пусто» для НЕОБЯЗАТЕЛЬНОГО поля — это «не задано»,
 *   а «длиннее границы» — всегда ошибка ввода (400), и её нельзя спутать с
 *   «не задано»: иначе поле молча очищалось бы.
 */
export const parseClientText = (value: unknown, max: number): ClientText => {
  if (typeof value !== 'string') return { ok: false, problem: 'not-a-string', max }
  const trimmed = value.trim()
  if (!trimmed) return { ok: false, problem: 'empty', max }
  if (trimmed.length > max) return { ok: false, problem: 'too-long', max }
  return { ok: true, value: trimmed }
}

/**
 * Обязательный текст: строка, непустая и не длиннее границы.
 *
 * @returns текст без краёв либо null — «плохой ввод» (любая причина).
 */
export const requiredClientText = (value: unknown, max: number): string | null => {
  const parsed = parseClientText(value, max)
  return parsed.ok ? parsed.value : null
}

/**
 * Копия текста, которая обязана влезть в поле с границей: обрезать по границе.
 *
 * Только для СНИМКОВ, которые сервер делает сам (имя автора в сообщении), а не
 * для авторского текста: там обрезанный хвост — потерянное сообщение, и такое
 * недопустимо (см. `parseClientText`).
 */
export const clipText = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max) : ''

/** Текст ответа для «слишком длинный ввод» — на русском, как остальные ответы. */
export const clientTextTooLong = (max: number): string => `Текст длиннее ${max} символов`

/**
 * Тело ответа 400 «плохой ввод» по причине отказа разбора текста.
 *
 * «Слишком длинный» получает пояснение (что именно не так), остальные причины —
 * без: «пусто» и «не строка» и так видны по форме.
 */
export const clientTextBadInput = (
  problem: ClientTextProblem,
  max: number,
): { ok: false; error?: string } =>
  problem === 'too-long' ? { ok: false, error: clientTextTooLong(max) } : { ok: false }
