import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «правило разбора клиентского ввода — в одном месте» (ADR-0011: правило —
// в одном месте; промт КАРМАНА #965).
//
// Класс дефекта. Правило «пришёл ли от клиента корректный идентификатор» было
// написано примерно в ТРИДЦАТИ местах и в ЧЕТЫРЁХ формах:
//
//   • `const id = Number(x)` + `Number.isInteger(id)` — самая частая. Но
//     `Number('')` = 0, `Number(null)` = 0, `Number(true)` = 1, `Number([5])` = 5,
//     `Number('1e3')` = 1000: «целое» по этой форме — не то же самое, что
//     «идентификатор»;
//   • `Number.isInteger(x)` без проверки положительности — 0 и минус проходили;
//   • `Number.isFinite(x)` — ещё слабее: дробные (1.5) и «1e3» (= 1000);
//   • `typeof x === 'number'` — без целочисленности и положительности.
//
// Расхождение было не косметическим: ОДИН И ТОТ ЖЕ мусорный ввод давал разные
// ответы — 400 в девяти маршрутах, 404 («записи нет») ещё в трёх и 403 («не твоя»)
// в платёжном диалоге. Клиентский мусор выглядел то как «плохой ввод», то как
// «записи нет», то как «доступ запрещён» — в зависимости от того, в какой маршрут
// клиент попал.
//
// КАНОН (lib/clientInput.ts): `parseIdParam` — положительное целое (число или строка
// из цифр), `parseMonthParam` — месяц «YYYY-MM» с номером 01..12. Читают их все.
//
// ОБЛАСТЬ ГЕЙТА — серверный код (web/src/**). Клиентские компоненты ('use client')
// исключены НАМЕРЕННО: там `Number(event.target.value)` — это чтение значения
// СВОЕГО же <select> (option'ы приходят с сервера), а проверку настоящего ввода
// делает сервер в маршруте (там — канон). Та же граница, что в гейте молчаливых
// ошибок (lib/silentErrors.gates.test.ts).
//
// Приёмка мутационная: вернуть в любой серверный файл старую форму
// (`const id = Number(x)` + `Number.isInteger(id)` или `typeof id !== 'number'`)
// — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'clientInput.gates.test.ts'
const CANON_HOME = 'lib/clientInput.ts'

const walk = (dir: string): string[] => {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full)
  }
  return out
}

/** Клиентский компонент — с директивой 'use client' в первых строках. */
const isClientComponent = (code: string): boolean => {
  const head = code.replace(/^\s*\/\/[^\n]*\n/gm, '').trimStart()
  return head.startsWith("'use client'") || head.startsWith('"use client"')
}

/**
 * Комментарии вырезаются ДО проверки: иначе гейт цепляет исторические упоминания
 * (описание дефекта в комментарии — не сам дефект).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/** Продакшн-исходники серверного кода: без тестов, без клиентских компонентов. */
const serverSources = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))
    .filter(({ code }) => !isClientComponent(code))

/**
 * Имя, похожее на идентификатор: `id`, `playerId`, `groupId`, `threadId`…
 *
 * Имена вроде `goals` или `n` сюда не попадают: у них другое правило (счёт матча,
 * разбор связи), и оно живёт в своём каноне.
 */
const isIdLike = (name: string): boolean => name === 'id' || /[a-z0-9]Id$/.test(name)

/**
 * Свой разбор даты из клиентского ввода — инлайновая копия правила.
 *
 * Правило «пришла ли календарная дата» было написано в ПЯТИ местах:
 *   • app/(frontend)/onboarding/child/submit/route.ts — литеральный regex
 *     «^\d{4}-\d{2}-\d{2}» (только форма, без календарной реальности);
 *   • app/(frontend)/account/child-account/route.ts — тот же regex, второй раз;
 *   • app/(frontend)/coach/match/route.ts — «Number.isNaN(Date.parse(…))»;
 *   • lib/sessionInput.ts — «Date.parse(…)» + «new Date(…).toISOString()»;
 *   • app/(frontend)/coach/payment/route.ts — «Number.isNaN(new Date(…).getTime())».
 *
 * Копии разошлись по ГЛАВНОМУ — по тому, проверяется ли СУЩЕСТВОВАНИЕ даты:
 * «2026-02-30» (30 февраля) JS разбирает в 2 марта, а Payload (проверка поля
 * типа date — `!isNaN(Date.parse(value))`) такую дату не отвергает. Итог:
 * дата рождения ребёнка доходила до БД и давала 409 «конфликт» вместо 400
 * «плохой ввод», а тренировка на 30 февраля молча создавалась на 2 марта.
 */
const INLINE_DATE_CHECKS: { re: RegExp; why: string }[] = [
  // Литеральный regex календарной даты («^\d{4}-\d{2}-\d{2}»).
  { re: /\^\\d\{4\}-\\d\{2\}-\\d\{2\}/, why: 'regex календарной даты' },
  // Инлайновая проверка «дата разбирается»: Number.isNaN(Date.parse(…)) и
  // Number.isNaN(new Date(…).getTime()). Только ВСТРОЕННАЯ форма: разбор
  // сохранённой даты (Date.parse в отдельную переменную — lib/chatRead.ts,
  // lib/rsvp.ts, lib/paymentInput.ts) — это другое правило, клиентского ввода оно
  // не касается.
  {
    re: /Number\.isNaN\(\s*(?:Date\.parse\(|new Date\()/,
    why: 'инлайновая проверка «дата разбирается»',
  },
]

/**
 * Файлы, которые ОБЯЗАНЫ читать правило разбора даты из канона.
 *
 * Список явный: «где-то в проекте» — это не проверка. Владелец, который завёл
 * новый путь записи даты, должен прочитать канон, а не скопировать regex.
 */
const DATE_CANON_CONSUMERS = [
  'app/(frontend)/account/child-account/route.ts',
  'app/(frontend)/coach/match/route.ts',
  'app/(frontend)/coach/payment/route.ts',
  'app/(frontend)/onboarding/child/submit/route.ts',
  'collections/Subscriptions.ts',
  'lib/sessionInput.ts',
]

/**
 * Поля дат, которые ОБЯЗАНЫ проверяться каноном на ПУТИ ЗАПИСИ КОЛЛЕКЦИИ.
 *
 * Гейт на дыру «канон прочитан для одной даты, а не для второй». В коллекции
 * `subscriptions` две даты — «оплачено с» и «оплачено по», — а канон читался
 * только для второй: «2026-02-30» (30 февраля) проходило и ТИХО превращалось
 * в 2 марта в журнале оплат.
 *
 * Список полный: каждая дата, которую вводит человек, обязана проверяться
 * каноном. Поведенческая проверка этого — в
 * collections/collectionDate.gates.test.ts (там же — перечень дат серверных).
 */
const COLLECTION_DATE_FIELDS: { file: string; fields: string[] }[] = [
  { file: 'collections/Subscriptions.ts', fields: ['paidFrom', 'paidUntil'] },
  { file: 'collections/TrainingSessions.ts', fields: ['startDate', 'endDate'] },
  { file: 'collections/Matches.ts', fields: ['matchDate'] },
  { file: 'collections/ChildRegistrations.ts', fields: ['dateOfBirth'] },
  { file: 'collections/Players.ts', fields: ['dateOfBirth'] },
  { file: 'collections/Branches.ts', fields: ['processorAgreementSignedAt', 'rknNotifiedAt'] },
  { file: 'collections/LegalDocuments.ts', fields: ['publishedAt'] },
]

/**
 * Даты, которые маршрут оплаты ОБЯЗАН проверять каноном (входной путь).
 *
 * Та же дыра, но на маршруте: «оплачено по» проверялось по канону, а «оплачено с»
 * — только порядком дат (paidRangeValid → Date.parse).
 */
const PAYMENT_ROUTE_DATES = ['paidUntil', 'paidFrom']

/** Блок одного поля коллекции: от `name: '…'` до следующего поля. */
const fieldBlock = (code: string, field: string): string => {
  const marker = `name: '${field}'`
  const start = code.indexOf(marker)
  if (start < 0) return ''
  const rest = code.slice(start + marker.length)
  const next = rest.search(/name: '/)
  return next < 0 ? rest : rest.slice(0, next)
}

/**
 * Потребители ТЕКСТОВОЙ формы идентификатора (`parseIdParam`).
 *
 * Текстовая форма — только там, где значение может прийти ТЕКСТОМ: URL-параметр,
 * query, cookie. Тело JSON — не может: там тип значения часть контракта, и «5»
 * строкой — это «клиент прислал не то, чего ждём» (400 «плохой ввод»).
 *
 * Список явный: «где-то в проекте» — это не проверка. Владелец, который завёл
 * новый путь чтения идентификатора, обязан решить: значение приходит текстом
 * (тогда `parseIdParam`) или из тела JSON (тогда `parseIdNumber`).
 *
 * Промежуточной формы больше нет (промт КАРМАНА #1294, 05.12): девять маршрутов
 * применяли к телу текстовую форму, и один и тот же класс ввода отвечал по-
 * разному в зависимости от маршрута.
 */
const TEXT_ID_CONSUMERS = [
  'app/(frontend)/chat/[id]/page.tsx',
  'app/(frontend)/coach/coverage/route.ts',
  'app/(frontend)/coach/legal/page.tsx',
  'app/(frontend)/coach/payment-chats/[id]/page.tsx',
  'app/(frontend)/coach/payments/player/[id]/page.tsx',
  'app/(frontend)/coach/question/[id]/page.tsx',
  'app/(frontend)/coach/question/[id]/reply/route.ts',
  'app/(frontend)/coach/question/[id]/status/route.ts',
  'app/(frontend)/coach/session/[id]/page.tsx',
  'app/(frontend)/match/[id]/page.tsx',
  'app/(frontend)/parent/ask/[id]/page.tsx',
  'app/(frontend)/parent/question/[id]/reply/route.ts',
  'app/(frontend)/privacy/page.tsx',
  'lib/branchContext.ts',
]

/**
 * Имена переменных, в которых лежит ТЕЛО запроса (прочитанное каноном
 * lib/requestBody.ts).
 *
 * По ним и ловится «текстовая форма применена к телу»: переменная тела
 * определяется по месту присваивания, а не по имени — переименование
 * переменной гейт не обойдёт.
 */
const bodyVarNames = (code: string): string[] => {
  const stripped = stripComments(code)
  const names = new Set<string>()
  const re = /(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?readJsonBody\s*\(/g
  let m: RegExpExecArray | null
  while ((m = re.exec(stripped)) !== null) names.add(m[1])
  return [...names]
}

describe('правило разбора клиентского ввода — в одном месте (ADR-0011)', () => {
  it('инлайновой копии правила нет: идентификатор не приводится к числу на месте', () => {
    const offenders: string[] = []
    for (const { rel, code } of serverSources()) {
      if (rel === CANON_HOME) continue // сам канон — эталон
      const stripped = stripComments(code)

      // Форма 1: `const id = Number(x)` / `parseInt(x)` / `parseFloat(x)`.
      const coerced = /(?:const|let)\s+(\w+)\s*=\s*(?:Number|parseInt|parseFloat)\s*\(/g
      let m: RegExpExecArray | null
      while ((m = coerced.exec(stripped)) !== null) {
        if (isIdLike(m[1])) offenders.push(`${rel}: приведение к числу (${m[1]})`)
      }

      // Форма 2: своя проверка целочисленности идентификатора.
      const integerCheck = /Number\.is(?:Integer|Finite)\(\s*(\w+)\s*\)/g
      while ((m = integerCheck.exec(stripped)) !== null) {
        if (isIdLike(m[1])) offenders.push(`${rel}: проверка целочисленности (${m[1]})`)
      }

      // Форма 3: своя проверка типа идентификатора (`typeof id !== 'number'`).
      // Поле объекта (`typeof body.id`) сюда не попадает — там сужение типа, а не
      // правило разбора идентификатора.
      const typeCheck = /typeof\s+(\w+)\s*!==?\s*'number'/g
      while ((m = typeCheck.exec(stripped)) !== null) {
        if (isIdLike(m[1])) offenders.push(`${rel}: проверка типа (${m[1]})`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('текстовая форма идентификатора живёт только там, где значение может прийти текстом', () => {
    // Приёмка мутационная: вернуть в любой серверный файл текстовую форму
    // (parseIdParam) в теле JSON — этот тест обязан покраснеть.
    const users = serverSources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /parseIdParam\s*\(/.test(stripComments(code)))
      .map(({ rel }) => rel)
    // Список исчерпывающий: и «лишний» потребитель (новая копия правила), и
    // «забытый» (файл переехал или переименован) краснеют здесь.
    expect(users.sort()).toEqual([...TEXT_ID_CONSUMERS].sort())
  })

  it('тело JSON читает идентификатор только числовой формой', () => {
    // Текстовая форма (parseIdParam) — для значений, которые могут прийти ТЕКСТОМ:
    // URL-параметр, query, cookie. Тело JSON — не может: тип значения в JSON —
    // часть контракта (канон, lib/clientInput.ts). Ловим по МЕСТУ присваивания:
    // переменная тела определяется по `= readJsonBody(`, а не по имени.
    const offenders: string[] = []
    for (const { rel, code } of serverSources()) {
      if (rel === CANON_HOME) continue
      const bodyVars = bodyVarNames(code)
      if (!bodyVars.length) continue
      const stripped = stripComments(code)
      const re = /parseIdParam\s*\(\s*([A-Za-z_$][\w$]*)/g
      let m: RegExpExecArray | null
      while ((m = re.exec(stripped)) !== null) {
        if (bodyVars.includes(m[1])) offenders.push(`${rel}: parseIdParam(${m[1]}…)`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('канон жив: положительное целое — единственный принимаемый идентификатор', () => {
    const code = readFileSync(join(SRC, 'lib', 'clientInput.ts'), 'utf8')
    expect(code).toMatch(/export const parseIdParam/)
    expect(code).toMatch(/export const parseIdNumber/)
    expect(code).toMatch(/export const parseMonthParam/)
    // Признак канона: положительное целое, а не «просто целое».
    expect(code).toMatch(/Number\.isSafeInteger\(/)
    expect(code).toMatch(/> 0/)
    // Неявное приведение JS к числу внутри канона не применяется: строка обязана
    // быть ИЗ ЦИФР (иначе '  ' и '1e3' снова стали бы идентификаторами).
    expect(code).toMatch(/DIGITS_ONLY/)
  })

  it('канон жив: календарная дата — форма И существование', () => {
    const code = readFileSync(join(SRC, 'lib', 'clientInput.ts'), 'utf8')
    expect(code).toMatch(/export const parseDateParam/)
    expect(code).toMatch(/export const isRealClientDate/)
    // Путь записи коллекции (админка/REST) — тот же канон, но только для
    // ИЗМЕНИВШЕГОСЯ значения: сохранённое значение проверять нельзя, иначе
    // запись станет непробиваемой для любой правки.
    expect(code).toMatch(/export const isRealClientDateChange/)
    // Признак канона: правило «дата существует» — сверка с обратным переходом
    // (getUTCDate/getUTCMonth/getUTCFullYear), а не только «Date.parse не NaN».
    expect(code).toMatch(/getUTCFullYear/)
    expect(code).toMatch(/getUTCMonth/)
    expect(code).toMatch(/getUTCDate/)
  })

  it('инлайновой копии правила разбора даты нет (свой regex или свой Date.parse)', () => {
    // Приёмка мутационная: вернуть в любой серверный файл свой regex даты или
    // свою проверку «Date.parse не NaN» — этот тест обязан покраснеть.
    const offenders: string[] = []
    for (const { rel, code } of serverSources()) {
      if (rel === CANON_HOME) continue // сам канон — эталон
      const stripped = stripComments(code)
      for (const { re, why } of INLINE_DATE_CHECKS) {
        if (re.test(stripped)) offenders.push(`${rel}: ${why}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it.each(DATE_CANON_CONSUMERS)('$file читает правило разбора даты из канона', (file) => {
    const code = readFileSync(`${SRC}/${file}`, 'utf8')
    expect(
      code,
      `${file}: правило разбора даты читается не из канона (lib/clientInput)`,
    ).toMatch(/parseDateParam|isRealClientDate|collectionDateValidate/)
  })

  it('правило разбора даты читают все известные потребители', () => {
    // Страховка от «канон есть, а читает его пол-проекта»: новый путь записи
    // даты обязан прийти в канон.
    const consumers = serverSources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /parseDateParam|isRealClientDate|collectionDateValidate/.test(code))
      .map(({ rel }) => rel)
    for (const expected of DATE_CANON_CONSUMERS) expect(consumers).toContain(expected)
  })

  it.each(COLLECTION_DATE_FIELDS)(
    '$file: календарную реальность проверяют ВСЕ даты коллекции ($fields)',
    ({ file, fields }) => {
      // Дыра, которую гейт «файл читает канон» не видел: канон в файле был,
      // но — для одной даты из двух. Смотрим блок КАЖДОГО поля отдельно.
      const code = stripComments(readFileSync(`${SRC}/${file}`, 'utf8'))
      for (const field of fields) {
        const block = fieldBlock(code, field)
        expect(block, `${file}: поле ${field} не найдено`).not.toBe('')
        expect(
          block,
          `${file}: поле ${field} не проверяет календарную реальность по канону (lib/clientInput)`,
        ).toMatch(/isRealClientDate|collectionDateValidate/)
      }
    },
  )

  it.each(PAYMENT_ROUTE_DATES)('маршрут /coach/payment проверяет каноном дату $date', (date) => {
    const code = stripComments(readFileSync(`${SRC}/app/(frontend)/coach/payment/route.ts`, 'utf8'))
    expect(
      code,
      `маршрут /coach/payment: дата ${date} не проверяется по канону (lib/clientInput)`,
    ).toMatch(new RegExp(`isRealClientDate\\(\\s*${date}\\s*\\)`))
  })

  it('канон читают потребители, и их достаточно много', () => {
    // Страховка от «канон есть, а читает его один файл»: правило без потребителей
    // — это не канон, а забытый модуль.
    const consumers = serverSources()
      .filter(({ rel }) => rel !== CANON_HOME)
      .filter(({ code }) => /parseIdParam|parseIdNumber/.test(code))
      .map(({ rel }) => rel)
    expect(consumers.length).toBeGreaterThanOrEqual(20)
    expect(consumers).not.toContain(CANON_HOME)
  })

  it('область гейта не схлопнулась в ноль (страховка на «гейт перестал смотреть»)', () => {
    // Если обход перестанет видеть серверный код (переезд папки, смена расширения),
    // гейт обязан краснеть, а не молча зеленеть.
    expect(serverSources().length).toBeGreaterThanOrEqual(80)
  })
})
