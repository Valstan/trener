// КАНОН «разбор клиентского ввода» (ADR-0011: одно правило — одно место).
//
// Правило «пришёл ли от клиента корректный идентификатор» было написано в ~30 местах
// и в ЧЕТЫРЁХ разных формах. Формы расходились по ГЛАВНОМУ — по тому, что считать
// «целым id»:
//
//   • `Number.isInteger(Number(x))` — самая частая: строка приводится к числу, и
//     дальше проверяется «целое». Но `Number('')` = 0, `Number('  ')` = 0,
//     `Number(null)` = 0, `Number(true)` = 1, `Number([5])` = 5, `Number('1e3')` = 1000,
//     `Number('0x10')` = 16. То есть «целое» по этой форме — это НЕ «идентификатор»:
//     пустая строка и null проходили как id 0, а `true` — как id 1;
//   • `Number.isInteger(x)` без проверки положительности: 0 и отрицательные проходили
//     как «целые». Payload-id начинаются с 1, значит 0 и минус — это мусор, а не id;
//   • `Number.isFinite(x)` — ещё слабее: пропускал дробные (`1.5`) и принимал
//     `1e3` за id 1000;
//   • `typeof x === 'number'` — единственная форма, которая была написана ПРАВИЛЬНО.
//     Её знали меньше половины мест.
//
// Расхождение было не косметическим: ОДИН И ТОТ ЖЕ мусорный ввод давал РАЗНЫЕ ответы.
// Например `?id=0`:
//   • `/chat/read`, `/coach/legal/sign`, `/coach/player-group`, `/coach/requests/decide`,
//     `/coach/child-requests/assign`, `/coach/import/run` → 400 «плохой ввод»;
//   • `/coach/question/[id]/reply`, `/coach/question/[id]/status`,
//     `/parent/question/[id]/reply` → 404 «вопрос не найден» (id 0 проходил проверку
//     «целое», дальше база не нашла запись — а клиентский мусор выглядел как
//     «записи нет»);
//   • `/payment-chat/message` → 403 «не твоя»;
//   • `/account/child-account` → 404 «нет такого ребёнка».
// Тот же класс, что закрыт в промте КАРМАНА #932 для тела запроса: клиентский мусор
// не должен выглядеть как «записи нет» или «доступ запрещён» — это 400 «плохой ввод».
//
// ТЕПЕРЬ. Правило одно — здесь, и читают его все потребители:
//
//   Идентификатор — ПОЛОЖИТЕЛЬНОЕ ЦЕЛОЕ. Принимается:
//
//   • `parseIdParam` — значение, которое может прийти ТЕКСТОМ: URL-параметр, query,
//     cookie. Строка обязана быть ИЗ ЦИФР (никакого неявного приведения JS);
//   • `parseIdNumber` — значение из тела JSON, где ТИП значения часть контракта:
//     «5» вместо 5 означает «клиент прислал не то, чего ждём», и такой ввод
//     отвергается (это зафиксировано тестами lib/chatInput.test.ts,
//     lib/sessionInput.test.ts и lib/staffInvite.test.ts).
//
// ⚠️ ФОРМА ВЫБИРАЕТСЯ ПО ИСТОЧНИКУ, А НЕ ПО ВЫРАЗУ «А МОЖЕТ ПРИЙТИ ТЕКСТОМ».
// Промежуточной формы («тело JSON, но принимаем и строку») больше нет: она
// означала, что одно и то же правило живёт в двух формах, и один и тот же
// класс ввода отвечает по-разному в зависимости от маршрута. Промт КАРМАНА
// #1294 (05.12) закрыл последние девять таких мест:
//
//   • app/(frontend)/parent/ack/route.ts — notificationId;
//   • app/(frontend)/account/child-account/route.ts — playerId;
//   • app/(frontend)/account/child-request/respond/route.ts — requestId;
//   • app/(frontend)/coach/legal/sign/route.ts — branchId;
//   • app/(frontend)/coach/child-requests/assign/route.ts — requestId, parentId;
//   • app/(frontend)/coach/player-group/route.ts — playerId, groupId;
//   • app/(frontend)/coach/requests/decide/route.ts — id, branchId;
//   • app/(frontend)/payment-chat/message/route.ts — threadId, branchId;
//   • lib/matches.ts (parseMatchScorers) — playerId.
//
// Гейт на возврат формы — lib/clientInput.gates.test.ts (список потребителей
// текстовой формы — явный).
//
// Не принимается ни там, ни там: 0, отрицательные, дробные, NaN/Infinity, '', '  ',
// null, undefined, true/false, массивы и объекты, а также строки, которые JS неявно
// приводит к числу ('1e3' → 1000, '0x10' → 16, '  ' → 0). Неявное приведение —
// источник дефекта: `Number(true)` = 1, и клиентский мусор молча становился записью
// №1.
//
// Месяц — `parseMonthParam`: «YYYY-MM» с номером месяца 01..12.
//
// Дата — `parseDateParam` («YYYY-MM-DD»), `isRealClientDate` (любая разбираемая
// форма) и `isRealClientDateChange` (путь записи коллекции): присланная дата
// должна СУЩЕСТВОВАТЬ как календарная. Месяц проверялся по номеру, а день по
// календарю не проверялся — и JS разбирает «2026-02-30» в 2 марта, так что
// несуществующая дата тихо меняла смысл ввода (см. раздел «Календарная дата»
// ниже).
//
// Поведение. Для ВАЛИДНЫХ значений ничего не меняется — это чистый вынос правила в
// одно место. Осознанные изменения (дефекты, а не «на вкус»):
//
//   1. НЕПОЛОЖИТЕЛЬНЫЕ и дробные id больше не проходят как «целые»: `?id=0` и
//      `?id=-1` → 400 там, где раньше доходили до базы и выглядели как «не найдено»;
//      `?id=1.5` → 404 (страница) вместо запроса к базе с дробным id;
//   2. `Number('1e3')` = 1000 больше не считается id 1000;
//   3. `true`/`[]`/пустая строка в поле id больше не превращаются в id 1/5/0;
//   4. `/parent/ack` больше не принимает ЛЮБУЮ строку как id уведомления;
//   5. (промт КАРМАНА #1294, 05.12) ИДЕНТИФИКАТОР ИЗ ТЕЛА JSON — ТОЛЬКО ЧИСЛО:
//      девять маршрутов применяли к телу текстовую форму (`parseIdParam`) и
//      принимали «5» строкой, тогда как восемь маршрутов такой ввод отвергали.
//      Один и тот же класс ввода отвечал по-разному в зависимости от маршрута
//      — ровно тот дефект, что закрыт в промтах #965 и #1032 («клиентский мусор
//      должен выглядеть как 400 «плохой ввод», а не как «получилось»»).
//      Для валидного ввода ничего не изменилось: все клиентские формы проекта
//      шлют id ЧИСЛОМ (проверено по всем вызовам fetch к этим маршрутам) —
//      изменился только ответ на мусорный ввод, и теперь он одинаковый везде.
//
// Гейт на возврат копии — lib/clientInput.gates.test.ts.

/** Строка из цифр — единственная форма текста, которую мы считаем идентификатором. */
const DIGITS_ONLY = /^\d+$/

/** Месяц «YYYY-MM», номер месяца 01..12. */
const MONTH_FORMAT = /^\d{4}-(?:0[1-9]|1[0-2])$/

/** Дата «YYYY-MM-DD» — строгая форма (её отдаёт <input type="date">). */
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/

/**
 * Календарная часть даты в начале строки: «2026-02-30» или «2026-02-30T18:00».
 *
 * Часть, а не вся строка: дату-время присылают в разных формах («2026-07-20T10:00»
 * из <input type="datetime-local">, «2026-07-20T07:00:00.000Z» с клиента), и
 * календарный день в них — один и тот же.
 */
const DATE_HEAD = /^(\d{4})-(\d{2})-(\d{2})/

/**
 * Идентификатор, пришедший ЧИСЛОМ (тело JSON, где тип значения — часть контракта).
 *
 * @returns положительное целое либо null — «это не идентификатор».
 */
export const parseIdNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null

/**
 * Идентификатор, пришедший текстом (URL-параметр, query, cookie) или числом.
 *
 * Текст принимается только ИЗ ЦИФР: неявное приведение JS ('  ' → 0, '1e3' → 1000,
 * '0x10' → 16) — источник дефекта, а не способ передать идентификатор.
 *
 * @returns положительное целое либо null — «это не идентификатор».
 */
export const parseIdParam = (value: unknown): number | null => {
  if (typeof value === 'number') return parseIdNumber(value)
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!DIGITS_ONLY.test(trimmed)) return null
  const n = Number(trimmed)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/**
 * Разбор месяца «YYYY-MM» из клиентского ввода (query-параметр `month`).
 *
 * Номер месяца обязан быть 01..12: строка «2026-13» проходит «похожий на дату»
 * фильтр, но месяца 13 не бывает — и без этой проверки на экране оплат появлялось
 * «Invalid Date», а соседние месяцы в навигации уезжали на 2027 год.
 *
 * @returns «YYYY-MM» либо null — «это не месяц».
 */
export const parseMonthParam = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return MONTH_FORMAT.test(trimmed) ? trimmed : null
}

// ── Календарная дата ──────────────────────────────────────────────────────────
//
// ПРАВИЛО (тот же канон, соседняя с месяцем): присланная клиентом дата должна
// СУЩЕСТВОВАТЬ. Месяц проверялся по номеру (01..12) — а день по календарю никто
// не проверял, и это стоило тихих подмен.
//
// Раньше проверяли только ФОРМУ: «похоже на дату» (regex «YYYY-MM-DD») или
// «разбирается ли Date.parse». Но JS разбирает несуществующие даты в СОСЕДНИЕ:
//
//   new Date('2026-02-30')            → 2 марта 2026
//   new Date('2026-02-29')            → 1 марта 2026 (2026 не високосный)
//   new Date('2026-02-30T18:00')      → 2 марта 2026
//
// Итог был тихим — ровно тот класс, что закрыт в промтах КАРМАНА #965 и #1032
// («клиентский мусор должен выглядеть как 400 «плохой ввод», а не как «получилось»
// или как «ошибка сервера»»):
//
//   • РАСПИСАНИЕ: тренер поставил тренировку на 30 февраля — сервер тихо создал
//     её на 2 марта (пуши родителям ушли на другую дату, тренер видел «создано»).
//   • ДАТА РОЖДЕНИЯ: «2026-02-30» доходила до БД, и Payload её НЕ отвергает —
//     его проверка даты это `!isNaN(Date.parse(value))`, а Date.parse('2026-02-30')
//     не NaN. Дальше маршрут отвечал 409 «конфликт» (сбой записи) вместо
//     400 «плохой ввод».
//
// ВАЛИДАЦИЯ PAYLOAD НАС НЕ СПАСАЕТ: `Date.parse('2026-02-30')` — не NaN, значит
// поле типа `date` считает такую дату корректной. Реальность календаря проверяем
// мы сами — в одном месте.

/**
 * Существует ли такая календарная дата.
 *
 * «2026-02-30» — нет (февраль 2026 не 30-дневный), «2024-02-29» — есть (2024
 * високосный). Считаем в UTC: переполнение месяца в Date не зависит от зоны.
 */
const realCalendarDate = (year: number, month: number, day: number): boolean => {
  const probe = new Date(Date.UTC(year, month - 1, day))
  // Date.UTC для года 0..99 отдаёт 19xx — возвращаем год, какой задали.
  if (year >= 0 && year <= 99) probe.setUTCFullYear(year)
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

/**
 * Клиентская дата — разбираемая И календарно настоящая.
 *
 * Формы принимаются те же, что и раньше (любая, которую понимает Date.parse):
 * сужение формы было бы изменением поведения. Добавляется ровно одно — дата
 * должна существовать.
 *
 * Строка БЕЗ календарной части «YYYY-MM-DD» не судится: другая форма — другое
 * правило (например, «30.02.2026» — не наша форма, и разбирается она как угодно).
 *
 * @returns true — дату можно принимать.
 */
export const isRealClientDate = (value: unknown): boolean => {
  if (typeof value !== 'string' || !value) return false
  if (Number.isNaN(Date.parse(value))) return false
  const head = DATE_HEAD.exec(value)
  if (!head) return true
  return realCalendarDate(Number(head[1]), Number(head[2]), Number(head[3]))
}

/**
 * Календарная реальность на ПУТИ ЗАПИСИ КОЛЛЕКЦИИ (админка Payload, REST-PATCH).
 *
 * Тот же канон, что `isRealClientDate`, но с одной оговоркой: судится ТОЛЬКО то
 * значение, которое ИЗМЕНИЛОСЬ. Payload проверяет и СОХРАНЁННОЕ значение, поэтому
 * проверка сохранённого сделала бы запись непробиваемой для ЛЮБОЙ правки — ровно тот
 * случай, о котором сказано в hooks/guardSessionRange.ts: «иначе гейт запер бы её
 * намертву, и починить её было бы нечем». Неизменённое значение — не наш ввод, и
 * судить его нельзя.
 *
 * @param value значение поля (входящее, если поле прислали; сохранённое — если нет)
 * @param previousValue сохранённое значение поля (`previousValue` из validate)
 */
export const isRealClientDateChange = (value: unknown, previousValue: unknown): boolean => {
  if (value === previousValue) return true // поле не трогали — судить нечего
  if (value == null) return true // не задано
  // Дата-объект: календарный день в нём уже потерян (new Date('2026-02-30') — это
  // 2 марта), судить тут нечего — это осознанный момент от серверного кода.
  if (value instanceof Date) return !Number.isNaN(value.getTime())
  return isRealClientDate(value)
}

/**
 * Дата «YYYY-MM-DD» из клиентского ввода: строгая форма + календарная реальность.
 *
 * Строгая форма — та, что отдаёт <input type="date">. Дата рождения ребёнка
 * приходит именно такой.
 *
 * @returns «YYYY-MM-DD» либо null — «это не дата».
 */
export const parseDateParam = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!DATE_FORMAT.test(trimmed)) return null
  const [year, month, day] = trimmed.split('-').map(Number)
  return realCalendarDate(year, month, day) ? trimmed : null
}

// ─── Проверка даты на ПУТИ ЗАПИСИ КОЛЛЕКЦИИ (админка, REST-PATCH) ───────────
//
// ГДЕ ЖИВЁТ ПРАВИЛО. Правило «календарная дата существует» проверяется на трёх
// слоях:
//
//   • маршрут (app/**/route.ts) — по канону (isRealClientDate);
//   • путь записи коллекции (админка Payload, REST-PATCH) — по канону
//     (isRealClientDateChange);
//   • штатная проверка поля типа `date` в Payload — «!isNaN(Date.parse(value))».
//
// Третий слой НЕ отвергает несуществующую дату: JS разбирает «2026-02-30» в
// 2 марта, и правка тренировки или матча в админке тихо меняла дату на 2 марта
// (на маршрутах тот же ввод отвергается — расхождение путей). Правило на этом
// слое знало только ОДНУ дату из двух в коллекции оплат, а в остальных
// коллекциях с клиентскими датами — не знало вовсе.
//
// ⚠️ ПОЧЕМУ ПРАВИЛО ЖИВЁТ В ФУНКЦИИ, А НЕ ПОВТОРЯЕТСЯ В КАЖДОМ ПОЛЕ. Кастомная
// `validate` ВЫТЕСНЯЕТ штатную проверку поля: Payload ставит свою проверку поля
// типа `date` только если кастомной нет (payload/dist/fields/config/sanitize.js),
// а «поле обязательное» проверяется ИМЕННО в штатной
// (payload/dist/fields/validations.js — больше этой проверки нет нигде).
// Значит кастомная проверка обязана взять на себя всё, что делала штатная, —
// иначе правило теряется ТИХО:
//
//   • «поле обязательное» — иначе «Оплачено по» (required: true) можно было бы
//     не заполнить: проверка проходила, а запись падала уже на NOT NULL в БД
//     (500 вместо отказа по вводу);
//   • «это вообще дата» — мусор отвергается и календарной проверкой, но ТЕКСТ
//     отказа должен быть ШТАТНЫМ («не дата»), а не «несуществующая дата»: клиент
//     ждёт текст Payload, а не текст поля.
//
// Канон ниже повторяет семантику штатной проверки Payload (те же тексты отказа —
// через `req.t`) и ДОБАВЛЯЕТ ровно одно новое правило: календарную реальность.
//
// ЧТО НЕ МЕНЯЕТСЯ. Для валидного ввода поведение прежнее: те же даты принимаются,
// те же отказы с теми же текстами. Судится ТОЛЬКО изменившееся значение: Payload
// проверяет и СОХРАНЁННОЕ значение поля, а судить его нельзя — иначе запись с
// нестандартной датой стала бы непробиваемой для ЛЮБОЙ правки (ровно тот случай,
// о котором сказано в hooks/guardSessionRange.ts).
//
// Гейт на возврат копии правила и на потерю обязательности —
// collections/collectionDate.gates.test.ts.

/** Ключи переводов Payload, которые использует канон. */
type CollectionDateTranslationKey = 'validation:required' | 'validation:notValidDate'

/** Опции, которые Payload передаёт полевой проверке (`validate`). */
export type CollectionDateOptions = {
  /**
   * Переводчик Payload — тексты штатной проверки поля (те же, что у Payload).
   *
   * Ключи — узким набором: `TFunction` Payload принимает ключ из перечисления
   * известных переводов, и функция с широким `key: string` ему не подошла бы
   * (тип параметра проверяется contravariant'но).
   */
  req: { t: (key: CollectionDateTranslationKey, vars?: Record<string, unknown>) => string }
  /** Сохранённое значение поля: его судить нельзя. */
  previousValue?: unknown
  /** Поле обязательное? Payload кладёт это в опции сам (в `validate` приходит ...field). */
  required?: boolean
  /** Соседние поля — для правил, где дата сравнивается с другой датой. */
  siblingData?: Record<string, unknown>
}

/** Дополнительное правило поля — выполняется ПОСЛЕ канона (например, порядок двух дат). */
export type CollectionDateExtra = (
  value: unknown,
  options: CollectionDateOptions,
) => true | string

/**
 * Проверка даты на пути записи коллекции (админка Payload, REST-PATCH).
 *
 * Собирает в одном месте всё, что проверяет штатная проверка поля типа `date`,
 * плюс календарную реальность. Вызывается как `validate` поля:
 *
 *     validate: collectionDateValidate('«Оплачено по» — несуществующая дата')
 *
 * @param notRealDateMessage текст отказа для даты, которой нет в календаре
 * @param extra дополнительное правило поля (порядок дат и т.п.)
 */
export const collectionDateValidate =
  (notRealDateMessage: string, extra?: CollectionDateExtra) =>
  (value: unknown, options: CollectionDateOptions): true | string => {
    const { req, previousValue, required } = options
    // 1. «поле обязательное» — штатная проверка Payload отдаёт это ТЕКСТОМ
    //    «Это обязательное поле.». Кастомная проверка её вытесняет, поэтому
    //    повторяем здесь — иначе required перестаёт проверяться вовсе.
    if (!value) return required ? req.t('validation:required') : true
    // 2. «это вообще дата» — тот же отказ, что у штатной проверки Payload.
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return req.t('validation:notValidDate', { value })
    } else if (Number.isNaN(Date.parse(String(value)))) {
      return req.t('validation:notValidDate', { value })
    }
    // 3. Календарная реальность — по канону; судится ТОЛЬКО изменившееся значение.
    if (!isRealClientDateChange(value, previousValue)) return notRealDateMessage
    // 4. Дополнительное правило поля.
    return extra ? extra(value, options) : true
  }

// ─── Проверка числа на ПУТИ ЗАПИСИ КОЛЛЕКЦИИ (админка, REST-PATCH) ───────────
//
// ТОТ ЖЕ КЛАСС ДЕФЕКТА, что у даты выше: кастомная `validate` ВЫТЕСНЯЕТ штатную
// проверку поля (payload/dist/fields/config/sanitize.js:153 — свою проверку поля
// Payload ставит ТОЛЬКО если кастомной нет), а в штатной проверке поля типа
// `number` живут ВСЕ ограничения сразу: «поле обязательное», «это вообще
// число», `min` и `max` (payload/dist/fields/validations.js). Значит кастомная
// проверка обязана взять на себя всё, что делала штатная, — иначе ограничение,
// объявленное в конфиге поля, просто НЕ ВЫПОЛНЯЕТСЯ.
//
// Что было из-за этого. У полей счёта матча объявлены `min: 0` и
// `max: MAX_MATCH_SCORE` (999), и своя проверка («счёт вводится целиком»)
// эти границы вытеснила. Замерено живьём на стенде (04.12): PATCH
// /api/matches/:id с `{"scoreOur": 1000, "scoreOpponent": 1000}` отвечал
// 200 — и счёт 1000 МОЛЧА ПИСАЛСЯ в базу (колонка `numeric`, без
// CHECK-ограничения); счёт -1 — тоже. Маршруты /coach/match и
// /coach/match/result тот же ввод отвергали (400): то же правило на трёх
// путях записи, а на двух из них.
//
// КАНОН. Проверка числа повторяет семантику штатной проверки Payload (те же
// тексты отказа — через `req.t`) и ничего сверх неё не добавляет:
// «поле обязательное» → «Это обязательное поле.», «это вообще число» →
// «Пожалуйста, введите корректный номер.», границы → штатные «больше/меньше
// допустимого значения».
//
// ГРАНИЦЫ берутся ИЗ САМОГО ПОЛЯ: Payload передаёт в опции проверки всю
// конфигурацию поля (`...field`), поэтому `min`/`max` объявляются ОДИН раз —
// в конфиге поля, и канон их читает, а не знает свои.
//
// ЧТО НЕ МЕНЯЕТСЯ. Для валидного ввода поведение прежнее: те же значения
// принимаются, те же отказы с теми же текстами. Судится ТОЛЬКО изменившееся
// значение: Payload проверяет и СОХРАНЁННОЕ значение поля, а судить его
// нельзя — иначе запись, где счёт уже вышел за границу (такое значение могло
// попасть в базу до починки), стала бы непробиваемой для ЛЮБОЙ правки (ровно
// тот случай, о котором сказано в hooks/guardSessionRange.ts).
//
// Гейт на возврат копии правила и на потерю границ —
// collections/collectionNumber.gates.test.ts.

/** Ключи переводов Payload, которые использует канон. */
type CollectionNumberTranslationKey =
  | 'validation:required'
  | 'validation:enterNumber'
  | 'validation:greaterThanMax'
  | 'validation:lessThanMin'
  | 'general:value'

/** Опции, которые Payload передаёт полевой проверке (`validate`). */
export type CollectionNumberOptions = {
  /**
   * Переводчик Payload — тексты штатной проверки поля (те же, что у Payload).
   *
   * Ключи — узким набором: `TFunction` Payload принимает ключ из перечисления
   * известных переводов, и функция с широким `key: string` ему не подошла бы
   * (тип параметра проверяется contravariant'но).
   */
  req: { t: (key: CollectionNumberTranslationKey, vars?: Record<string, unknown>) => string }
  /** Сохранённое значение поля: его судить нельзя. */
  previousValue?: unknown
  /** Поле обязательное? Payload кладёт это в опции сам (в `validate` приходит ...field). */
  required?: boolean
  /** Нижняя граница — из конфигурации поля (`min`). */
  min?: number | null
  /** Верхняя граница — из конфигурации поля (`max`). */
  max?: number | null
  /** Соседние поля — для правил, где значение сравнивается с соседним. */
  siblingData?: Record<string, unknown>
}

/** Дополнительное правило поля — выполняется ПОСЛЕ канона. */
export type CollectionNumberExtra = (
  value: unknown,
  options: CollectionNumberOptions,
) => true | string

/**
 * Число ли значение — ровно по смыслу штатной проверки Payload
 * (payload/dist/utilities/isNumber.js): пустая строка и null/undefined — не
 * число; остальное — число, если `Number(value)` не NaN.
 */
const isNumberValue = (value: unknown): boolean => {
  if (value === null || value === undefined) return false
  if (typeof value === 'string' && value.trim() === '') return false
  return !Number.isNaN(Number(value))
}

/**
 * Проверка числа на пути записи коллекции (админка Payload, REST-PATCH).
 *
 * Возвращает `validate` поля: повторяет штатную проверку Payload для поля типа
 * `number` (обязательность, «это число», `min`/`max`) — то, что кастомная
 * проверка вытесняет, — и затем выполняет дополнительное правило поля.
 *
 *     validate: collectionNumberValidate((value, { siblingData }) => …)
 *
 * @param extra дополнительное правило поля (например, «счёт вводится целиком»)
 */
export const collectionNumberValidate =
  (extra?: CollectionNumberExtra) =>
  (value: unknown, options: CollectionNumberOptions): true | string => {
    const { req, previousValue, required, min, max } = options
    // 1. «поле обязательное» — штатная проверка Payload отдаёт это ТЕКСТОМ
    //    «Это обязательное поле.». Кастомная проверка её вытесняет, поэтому
    //    повторяем здесь — иначе required перестаёт проверяться вовсе.
    if (!value && !isNumberValue(value)) return required ? req.t('validation:required') : true
    // 2. «это вообще число» — тот же отказ, что у штатной проверки Payload.
    if (!isNumberValue(value)) return req.t('validation:enterNumber')
    // 3. Границы `min`/`max` — штатные и тоже вытеснялись. Судится ТОЛЬКО
    //    изменившееся значение: сохранённое судить нельзя (см. абзац выше).
    if (value !== previousValue) {
      const number = parseFloat(String(value))
      if (typeof max === 'number' && number > max) {
        return req.t('validation:greaterThanMax', { label: req.t('general:value'), max, value })
      }
      if (typeof min === 'number' && number < min) {
        return req.t('validation:lessThanMin', { label: req.t('general:value'), min, value })
      }
    }
    // 4. Дополнительное правило поля.
    return extra ? extra(value, options) : true
  }
