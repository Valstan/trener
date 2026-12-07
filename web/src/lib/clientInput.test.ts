import { describe, expect, it } from 'vitest'

import {
  collectionDateValidate,
  collectionNumberValidate,
  isRealClientDate,
  isRealClientDateChange,
  parseDateParam,
  parseIdNumber,
  parseIdParam,
  parseMonthParam,
} from './clientInput'

// Юнит-тест канона «разбор клиентского ввода» (web/src/lib/clientInput.ts).
//
// Проверяем ровно то, ради чего канон выделялся: НЕЯВНОЕ приведение JS к числу
// («Number('')» = 0, «Number(true)» = 1, «Number('1e3')» = 1000) больше не проходит
// как идентификатор, а неположительные и дробные id отвергаются.

describe('канон разбора идентификатора из числа (parseIdNumber)', () => {
  it('положительное целое принимается', () => {
    expect(parseIdNumber(1)).toBe(1)
    expect(parseIdNumber(42)).toBe(42)
  })

  it('ноль и отрицательные — не идентификаторы', () => {
    // Payload-id начинаются с 1. Раньше 0 проходил проверку «целое» — и мусорный
    // ввод выглядел как «записи нет».
    expect(parseIdNumber(0)).toBeNull()
    expect(parseIdNumber(-1)).toBeNull()
  })

  it('дробные и не-конечные — не идентификаторы', () => {
    expect(parseIdNumber(1.5)).toBeNull()
    expect(parseIdNumber(NaN)).toBeNull()
    expect(parseIdNumber(Infinity)).toBeNull()
  })

  it('неявное приведение JS к числу не работает', () => {
    // Раньше Number('') = 0, Number(null) = 0, Number(true) = 1, Number([5]) = 5 —
    // и всё это проходило проверку «целое».
    expect(parseIdNumber('')).toBeNull()
    expect(parseIdNumber('  ')).toBeNull()
    expect(parseIdNumber(null)).toBeNull()
    expect(parseIdNumber(undefined)).toBeNull()
    expect(parseIdNumber(true)).toBeNull()
    expect(parseIdNumber(false)).toBeNull()
    expect(parseIdNumber([])).toBeNull()
    expect(parseIdNumber([5])).toBeNull()
    expect(parseIdNumber({})).toBeNull()
  })

  it('слишком большое число — не идентификатор (не безопасное целое)', () => {
    expect(parseIdNumber(1e20)).toBeNull()
  })

  it('СТРОКА ИЗ ЦИФР — не идентификатор: тип значения часть контракта', () => {
    // Промт КАРМАНА #1294. Тело JSON — это JSON: «7» строкой означает «клиент
    // прислал не то, чего ждём». Текстовая форма (parseIdParam) — для значений,
    // которые могут прийти текстом: URL-параметр, query, cookie.
    expect(parseIdNumber('7')).toBeNull()
    expect(parseIdNumber(' 7 ')).toBeNull()
    // Ради полноты: та же строка в ТЕКСТОВОЙ форме — законный идентификатор.
    expect(parseIdParam('7')).toBe(7)
  })
})

describe('канон разбора идентификатора из параметра (parseIdParam)', () => {
  it('положительное целое принимается', () => {
    expect(parseIdParam(1)).toBe(1)
    expect(parseIdParam(42)).toBe(42)
  })

  it('строка из цифр принимается (URL-параметр, query, cookie)', () => {
    expect(parseIdParam('7')).toBe(7)
    expect(parseIdParam(' 7 ')).toBe(7)
  })

  it('ноль и отрицательные — не идентификаторы', () => {
    expect(parseIdParam(0)).toBeNull()
    expect(parseIdParam(-1)).toBeNull()
    expect(parseIdParam('0')).toBeNull()
    expect(parseIdParam('-1')).toBeNull()
  })

  it('дробные и не-конечные — не идентификаторы', () => {
    expect(parseIdParam(1.5)).toBeNull()
    expect(parseIdParam('1.5')).toBeNull()
    expect(parseIdParam(NaN)).toBeNull()
    expect(parseIdParam(Infinity)).toBeNull()
  })

  it('неявное приведение JS к числу больше не работает', () => {
    expect(parseIdParam('')).toBeNull()
    expect(parseIdParam('  ')).toBeNull()
    expect(parseIdParam(null)).toBeNull()
    expect(parseIdParam(undefined)).toBeNull()
    expect(parseIdParam(true)).toBeNull()
    expect(parseIdParam(false)).toBeNull()
    expect(parseIdParam([])).toBeNull()
    expect(parseIdParam([5])).toBeNull()
    expect(parseIdParam({})).toBeNull()
  })

  it('строки, которые JS приводит к числу неявно, — мусор', () => {
    // Number('1e3') = 1000 и Number('0x10') = 16: id 1000 из запроса ?id=1e3 —
    // это не «идентификатор», а мусор, который молча указывал на другую запись.
    expect(parseIdParam('1e3')).toBeNull()
    expect(parseIdParam('0x10')).toBeNull()
    expect(parseIdParam('12.0')).toBeNull()
    expect(parseIdParam('abc')).toBeNull()
    expect(parseIdParam('-5')).toBeNull()
  })

  it('слишком большое число — не идентификатор (не безопасное целое)', () => {
    expect(parseIdParam(1e20)).toBeNull()
    expect(parseIdParam('99999999999999999999')).toBeNull()
  })
})

describe('канон разбора месяца (parseMonthParam)', () => {
  it('«YYYY-MM» принимается', () => {
    expect(parseMonthParam('2026-01')).toBe('2026-01')
    expect(parseMonthParam('2026-12')).toBe('2026-12')
    expect(parseMonthParam(' 2026-07 ')).toBe('2026-07')
  })

  it('номер месяца вне 01..12 отвергается', () => {
    // Главный дефект: 2026-13 проходил «похожий на дату» фильтр, и на экране оплат
    // появлялось «Invalid Date», а соседние месяцы уезжали на 2027 год.
    expect(parseMonthParam('2026-13')).toBeNull()
    expect(parseMonthParam('2026-00')).toBeNull()
    expect(parseMonthParam('2026-99')).toBeNull()
  })

  it('мусор отвергается', () => {
    expect(parseMonthParam('2026-1')).toBeNull()
    expect(parseMonthParam('26-01')).toBeNull()
    expect(parseMonthParam('2026/01')).toBeNull()
    expect(parseMonthParam('')).toBeNull()
    expect(parseMonthParam(null)).toBeNull()
    expect(parseMonthParam(undefined)).toBeNull()
    expect(parseMonthParam(202601)).toBeNull()
  })
})

describe('канон разбора календарной даты (parseDateParam)', () => {
  it('«YYYY-MM-DD» принимается', () => {
    expect(parseDateParam('2015-04-01')).toBe('2015-04-01')
    expect(parseDateParam('2026-07-20')).toBe('2026-07-20')
    expect(parseDateParam(' 2026-07-20 ')).toBe('2026-07-20')
  })

  it('29 февраля — по календарю (2024 високосный, 2026 нет)', () => {
    // Месяц проверялся по номеру (parseMonthParam), а ДЕНЬ по календарю не
    // проверял никто: JS разбирает «2026-02-29» в 1 марта, и дата рождения
    // тихо менялась на другой день.
    expect(parseDateParam('2024-02-29')).toBe('2024-02-29')
    expect(parseDateParam('2026-02-29')).toBeNull()
  })

  it('несуществующие даты отвергаются', () => {
    // Главный дефект: «2026-02-30» проходил regex формы, а Payload такую дату
    // не отвергает (его проверка — !isNaN(Date.parse(value)), а это не NaN).
    expect(parseDateParam('2026-02-30')).toBeNull()
    expect(parseDateParam('2026-04-31')).toBeNull()
    expect(parseDateParam('2026-06-31')).toBeNull()
    expect(parseDateParam('2026-09-31')).toBeNull()
    expect(parseDateParam('2026-11-31')).toBeNull()
    expect(parseDateParam('2026-13-01')).toBeNull()
    expect(parseDateParam('2026-00-10')).toBeNull()
    expect(parseDateParam('2026-01-00')).toBeNull()
    expect(parseDateParam('2026-01-32')).toBeNull()
  })

  it('мусор и не-строка отвергаются', () => {
    expect(parseDateParam('2015-4-1')).toBeNull()
    expect(parseDateParam('01.04.2015')).toBeNull()
    expect(parseDateParam('2015-04-01T10:00')).toBeNull()
    expect(parseDateParam('')).toBeNull()
    expect(parseDateParam(null)).toBeNull()
    expect(parseDateParam(undefined)).toBeNull()
    expect(parseDateParam(20150401)).toBeNull()
    expect(parseDateParam(new Date())).toBeNull()
  })
})

describe('канон календарной реальности клиентской даты (isRealClientDate)', () => {
  it('разбираемая существующая дата — принимается (любая форма)', () => {
    expect(isRealClientDate('2026-07-20T10:00')).toBe(true)
    expect(isRealClientDate('2026-07-20T07:00:00.000Z')).toBe(true)
    expect(isRealClientDate('2026-07-20')).toBe(true)
    expect(isRealClientDate('2024-02-29T10:00')).toBe(true)
  })

  it('несуществующая дата отвергается — а не уезжает на соседний месяц', () => {
    // new Date('2026-02-30T18:00') → 2026-03-02T15:00Z: тренировка на 30 февраля
    // молча создавалась на 2 марта, и пуши родителям уходили на другую дату.
    expect(isRealClientDate('2026-02-30T18:00')).toBe(false)
    expect(isRealClientDate('2026-02-30')).toBe(false)
    expect(isRealClientDate('2026-02-29T18:00')).toBe(false)
    expect(isRealClientDate('2026-13-01T18:00')).toBe(false)
  })

  it('мусор и не-строка отвергаются', () => {
    expect(isRealClientDate('мусор')).toBe(false)
    expect(isRealClientDate('')).toBe(false)
    expect(isRealClientDate(null)).toBe(false)
    expect(isRealClientDate(undefined)).toBe(false)
    expect(isRealClientDate(new Date())).toBe(false)
  })
})

// Путь записи коллекции (админка Payload, REST-PATCH). Тот же канон, но судится
// ТОЛЬКО изменившееся значение: Payload проверяет и СОХРАНЁННОЕ, и проверка
// сохранённого сделала бы запись непробиваемой для любой правки.
describe('канон календарной реальности на пути записи коллекции (isRealClientDateChange)', () => {
  it('изменившаяся несуществующая дата отвергается', () => {
    // Реальный дефект: «оплачено с 30.02.2026» проходило и тихо превращалось
    // в 2 марта в журнале оплат.
    expect(isRealClientDateChange('2026-02-30', '2026-01-01')).toBe(false)
    expect(isRealClientDateChange('2026-02-30T18:00', '2026-01-01')).toBe(false)
    expect(isRealClientDateChange('2026-02-29', '2026-01-01')).toBe(false)
  })

  it('изменившаяся существующая дата принимается', () => {
    expect(isRealClientDateChange('2026-02-28', '2026-01-01')).toBe(true)
    expect(isRealClientDateChange('2024-02-29', '2026-01-01')).toBe(true)
    expect(isRealClientDateChange('2026-12-31T00:00:00.000Z', '2026-01-01')).toBe(true)
  })

  it('НЕИЗМЕНИВШЕЕСЯ значение не судится — запись остаётся правоспособной', () => {
    // Главная оговорка: Payload проверяет и сохранённое значение. Если бы мы
    // судили и его, запись с нестандартной датой стала бы непробиваемой для
    // ЛЮБОЙ правки (ровно тот случай, о котором сказано в hooks/guardSessionRange.ts).
    expect(isRealClientDateChange('2026-02-30', '2026-02-30')).toBe(true)
    expect(isRealClientDateChange(undefined, undefined)).toBe(true)
    expect(isRealClientDateChange(null, null)).toBe(true)
    expect(isRealClientDateChange(null, undefined)).toBe(true)
  })

  it('дата-объект — осознанный момент от серверного кода, судить его нельзя', () => {
    // new Date('2026-02-30') — это уже 2 марта: календарный день потерян, и
    // серверный код (сиды) присылает осознанный момент.
    expect(isRealClientDateChange(new Date('2026-02-30'), '2026-01-01')).toBe(true)
    expect(isRealClientDateChange(new Date('мусор'), '2026-01-01')).toBe(false)
  })
})

// Проверка даты на пути записи коллекции (админка Payload, REST-PATCH).
//
// ГЛАВНОЕ, ЧТО ЗДЕСЬ ПРОВЕРЯЕТСЯ. Кастомная `validate` поля ВЫТЕСНЯЕТ штатную
// проверку поля типа `date` (payload/dist/fields/config/sanitize.js), а «поле
// обязательное» проверяет ИМЕННО штатная (payload/dist/fields/validations.js —
// больше её нет нигде). Значит кастомная проверка обязана взять обязательность
// на себя — иначе она теряется МОЛЧА: «Оплачено по» (required: true) можно было
// не заполнить, проверка проходила, а запись падала уже на NOT NULL в БД.
describe('канон проверки даты на пути записи коллекции (collectionDateValidate)', () => {
  const NOT_REAL = '«Дата» — несуществующая дата'
  // Переводчик Payload в тесте: возвращает сам ключ — так видно, КАКОЙ отказ.
  const req = { t: (key: string) => key }

  it('обязательное поле без значения отвергается (обязательность НЕ теряется)', () => {
    const validate = collectionDateValidate(NOT_REAL)
    expect(validate(undefined, { req, required: true })).toBe('validation:required')
    expect(validate(null, { req, required: true })).toBe('validation:required')
    expect(validate('', { req, required: true })).toBe('validation:required')
  })

  it('необязательное поле без значения — обычное «не задано»', () => {
    const validate = collectionDateValidate(NOT_REAL)
    expect(validate(undefined, { req })).toBe(true)
    expect(validate(null, { req })).toBe(true)
    expect(validate('', { req })).toBe(true)
  })

  it('мусор вместо даты отвергается тем же отказом, что у штатной проверки', () => {
    const validate = collectionDateValidate(NOT_REAL)
    expect(validate('мусор', { req, required: true, previousValue: '2026-01-01' })).toBe(
      'validation:notValidDate',
    )
    expect(validate(new Date('мусор'), { req, required: true, previousValue: '2026-01-01' })).toBe(
      'validation:notValidDate',
    )
  })

  it('несуществующая дата отвергается текстом поля', () => {
    const validate = collectionDateValidate(NOT_REAL)
    expect(validate('2026-02-30', { req, required: true, previousValue: '2026-01-01' })).toBe(NOT_REAL)
    expect(validate('2026-02-29', { req, required: true, previousValue: '2026-01-01' })).toBe(NOT_REAL)
  })

  it('настоящая дата проходит — поведение прежнее', () => {
    const validate = collectionDateValidate(NOT_REAL)
    expect(validate('2026-12-31', { req, required: true, previousValue: '2026-01-01' })).toBe(true)
    expect(validate('2024-02-29', { req, required: true, previousValue: '2026-01-01' })).toBe(true)
    expect(validate('2026-12-31T18:00:00.000Z', { req, required: true, previousValue: '2026-01-01' })).toBe(true)
  })

  it('НЕИЗМЕНИВШЕЕСЯ значение не судится — запись остаётся правоспособной', () => {
    const validate = collectionDateValidate(NOT_REAL)
    expect(validate('2026-02-30', { req, required: true, previousValue: '2026-02-30' })).toBe(true)
  })

  it('дополнительное правило поля выполняется ПОСЛЕ канона', () => {
    // Порядок дат в коллекции оплат — отдельное правило поля, и оно должно
    // сработать раньше, чем канон сочтёт дату несуществующей? Нет — наоборот:
    // сначала канон (форма и календарь), потом правило поля.
    const validate = collectionDateValidate(NOT_REAL, (value, { siblingData }) => {
      const until = typeof value === 'string' ? value : ''
      const from = typeof siblingData?.paidFrom === 'string' ? siblingData.paidFrom : null
      return from !== null && from > until ? 'порядок нарушен' : true
    })
    expect(validate('2026-12-31', { req, required: true, previousValue: '2026-01-01', siblingData: { paidFrom: '2027-01-01' } })).toBe(
      'порядок нарушен',
    )
    // Канон отверг несуществующую дату — до правила поля дело не дошло.
    expect(validate('2026-02-30', { req, required: true, previousValue: '2026-01-01', siblingData: { paidFrom: '2027-01-01' } })).toBe(
      NOT_REAL,
    )
  })
})

describe('канон проверки числа на пути записи коллекции (collectionNumberValidate)', () => {
  // Переводчик Payload в тесте: возвращает сам ключ — так видно, КАКОЙ отказ.
  const req = { t: (key: string) => key }
  // Границы приходят из конфигурации поля (Payload передаёт её в опциях).
  const bounds = { min: 0, max: 999 }

  it('обязательное поле без значения отвергается (обязательность НЕ теряется)', () => {
    const validate = collectionNumberValidate()
    expect(validate(undefined, { req, required: true, ...bounds })).toBe('validation:required')
    expect(validate(null, { req, required: true, ...bounds })).toBe('validation:required')
    expect(validate('', { req, required: true, ...bounds })).toBe('validation:required')
  })

  it('необязательное поле без значения — обычное «не задано»', () => {
    const validate = collectionNumberValidate()
    expect(validate(undefined, { req, ...bounds })).toBe(true)
    expect(validate(null, { req, ...bounds })).toBe(true)
    expect(validate('', { req, ...bounds })).toBe(true)
  })

  it('значение вне границ отвергается тем же отказом, что у штатной проверки', () => {
    const validate = collectionNumberValidate()
    expect(validate(1000, { req, ...bounds, previousValue: 3 })).toBe('validation:greaterThanMax')
    expect(validate(-1, { req, ...bounds, previousValue: 3 })).toBe('validation:lessThanMin')
  })

  it('значение в границах проходит — поведение прежнее', () => {
    const validate = collectionNumberValidate()
    expect(validate(0, { req, ...bounds, previousValue: 3 })).toBe(true)
    expect(validate(999, { req, ...bounds, previousValue: 3 })).toBe(true)
    expect(validate(3, { req, ...bounds, previousValue: 3 })).toBe(true)
  })

  it('мусор вместо числа отвергается тем же отказом, что у штатной проверки', () => {
    const validate = collectionNumberValidate()
    expect(validate('мусор', { req, ...bounds, previousValue: 3 })).toBe('validation:enterNumber')
  })

  it('НЕИЗМЕНИВШЕЕСЯ значение не судится — запись остаётся правоспособной (режим changed)', () => {
    // Payload проверяет и СОХРАНЁННОЕ значение поля, а судить его нельзя:
    // иначе запись, где значение уже вышло за границу (такое значение могло
    // попасть в базу до починки), стала бы непробиваемой для ЛЮБОЙ правки.
    // Режим `changed` — ровно для этого (у полей счёта, lib/matches.ts).
    const validate = collectionNumberValidate(undefined, { bounds: 'changed' })
    expect(validate(1000, { req, ...bounds, previousValue: 1000 })).toBe(true)
  })

  it('режим по умолчанию — как у штатной проверки Payload: значение поля судится всегда', () => {
    // Для полей, чьи границы не менялись, поведение прежнее: Payload передаёт
    // в проверку СЛИТОЕ значение (присланное клиентом, а если его нет —
    // сохранённое) и судит его тоже.
    const validate = collectionNumberValidate()
    expect(validate(1000, { req, ...bounds, previousValue: 1000 })).toBe('validation:greaterThanMax')
  })

  it('мусор по существу отвергается как «не число» (было — падение на БД, 500)', () => {
    // Штатная проверка Payload отвечает «число» на `true` (Number(true) = 1)
    // и на `[]` (Number([]) = 0): значение уходило в колонку `numeric`, и
    // Postgres отвечал «invalid input syntax for type numeric» — 500 вместо
    // 400 «плохой ввод».
    const validate = collectionNumberValidate()
    expect(validate(true, { req, ...bounds, previousValue: 3 })).toBe('validation:enterNumber')
    expect(validate(false, { req, ...bounds, previousValue: 3 })).toBe('validation:enterNumber')
    expect(validate([], { req, ...bounds, previousValue: 3 })).toBe('validation:enterNumber')
    expect(validate([5], { req, ...bounds, previousValue: 3 })).toBe('validation:enterNumber')
    // Настоящее число по-прежнему принимается — поведение прежнее.
    expect(validate(5, { req, ...bounds, previousValue: 3 })).toBe(true)
  })

  it('границы берутся из поля — канон не знает своих', () => {
    const validate = collectionNumberValidate()
    expect(validate(11, { req, min: 1, max: 10, previousValue: 5 })).toBe('validation:greaterThanMax')
    // Без границ в поле — ограничения нет, и канон ничего не выдумывает.
    expect(validate(11, { req, previousValue: 5 })).toBe(true)
  })

  it('дополнительное правило поля выполняется ПОСЛЕ канона', () => {
    const validate = collectionNumberValidate((value, { siblingData }) => {
      const other = siblingData?.scoreOpponent
      return (value == null) !== (other == null) ? 'счёт неполный' : true
    })
    expect(validate(2, { req, ...bounds, previousValue: 1, siblingData: { scoreOpponent: 3 } })).toBe(true)
    expect(validate(2, { req, ...bounds, previousValue: 1, siblingData: { scoreOpponent: null } })).toBe(
      'счёт неполный',
    )
    // Канон отверг значение вне границ — до правила поля дело не дошло.
    expect(validate(1000, { req, ...bounds, previousValue: 1, siblingData: { scoreOpponent: null } })).toBe(
      'validation:greaterThanMax',
    )
  })
})
