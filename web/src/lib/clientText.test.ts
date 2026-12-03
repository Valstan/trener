import { describe, expect, it } from 'vitest'

import {
  MAX_ANNOUNCEMENT_BODY,
  MAX_ANNOUNCEMENT_TITLE,
  MAX_CHAT_MESSAGE_BODY,
  MAX_MATCH_OPPONENT,
  MAX_QUESTION_BODY,
  MAX_REPLY_BODY,
  MAX_USER_NAME,
  clipText,
  clientTextTooLong,
  parseClientText,
  requiredClientText,
} from './clientText'

// ПРОМТ КАРМАНА #1058: границы текста клиента — одно правило.
// Раньше текст обрезался по лимиту МОЛЧА (`body.trim().slice(0, 2000)`): отправитель
// видел «отправлено», получатель — обрезанный текст, и хвост исчезал без слов.
// А в шести полях границы не было вовсе — слишком длинный текст ловился
// валидацией Payload (400 с внутренним английским текстом).

describe('границы текста клиента', () => {
  it('принимает текст в границах и обрезает края', () => {
    expect(parseClientText('  привет  ', 100)).toEqual({ ok: true, value: 'привет' })
    expect(parseClientText('x'.repeat(100), 100)).toEqual({ ok: true, value: 'x'.repeat(100) })
  })

  it('пустой текст — не «текст», а отсутствие текста', () => {
    expect(parseClientText('', 100)).toEqual({ ok: false, problem: 'empty', max: 100 })
    expect(parseClientText('   ', 100)).toEqual({ ok: false, problem: 'empty', max: 100 })
    expect(parseClientText('\n\t ', 100)).toEqual({ ok: false, problem: 'empty', max: 100 })
  })

  it('не строка — «плохой ввод», а не пустой текст', () => {
    // Число/объект/массив не превращаются в строку неявным приведением.
    expect(parseClientText(42, 100)).toEqual({ ok: false, problem: 'not-a-string', max: 100 })
    expect(parseClientText(null, 100)).toEqual({ ok: false, problem: 'not-a-string', max: 100 })
    expect(parseClientText(undefined, 100)).toEqual({ ok: false, problem: 'not-a-string', max: 100 })
    expect(parseClientText(['a'], 100)).toEqual({ ok: false, problem: 'not-a-string', max: 100 })
    expect(parseClientText({ a: 1 }, 100)).toEqual({ ok: false, problem: 'not-a-string', max: 100 })
  })

  it('длиннее границы — отдельная причина, её нельзя спутать с пустым', () => {
    // «Пусто» для необязательного поля — «не задано», а «длиннее» — ошибка
    // ввода: иначе поле молча очищалось бы вместо отказа.
    expect(parseClientText('x'.repeat(101), 100)).toEqual({
      ok: false,
      problem: 'too-long',
      max: 100,
    })
  })

  it('граница считается ПОСЛЕ обрезки краёв', () => {
    // 100 символов + пробелы = ровно граница: проходит.
    expect(parseClientText(`  ${'x'.repeat(100)}  `, 100)).toEqual({
      ok: true,
      value: 'x'.repeat(100),
    })
    // 101 символ + пробелы = длиннее границы: не проходит.
    expect(parseClientText(`  ${'x'.repeat(101)}  `, 100).ok).toBe(false)
  })

  it('requiredClientText отдаёт текст или null — как у остальных канонов', () => {
    expect(requiredClientText(' ок ', 10)).toBe('ок')
    expect(requiredClientText('', 10)).toBeNull()
    expect(requiredClientText('x'.repeat(11), 10)).toBeNull()
    expect(requiredClientText(7, 10)).toBeNull()
  })

  it('clipText режет копию по границе и не трогает ничего, кроме хвоста', () => {
    expect(clipText('abc', 10)).toBe('abc')
    expect(clipText('x'.repeat(150), 120)).toBe('x'.repeat(120))
    // Края не обрезаются: снимок имени берётся как есть (иначе изменилось бы
    // то, что показывают в чате).
    expect(clipText(' abc ', 10)).toBe(' abc ')
    expect(clipText(undefined, 10)).toBe('')
    expect(clipText(42, 10)).toBe('')
  })

  it('текст ответа про слишком длинный ввод — на русском', () => {
    expect(clientTextTooLong(140)).toBe('Текст длиннее 140 символов')
  })

  it('границы совпадают с теми, что были в коллекциях и формах', () => {
    // Числа НЕ меняются: те же, что стояли в maxLength коллекций и maxLength
    // клиентских форм. Переезд в канон — без смены контракта.
    expect(MAX_ANNOUNCEMENT_TITLE).toBe(140)
    expect(MAX_ANNOUNCEMENT_BODY).toBe(2000)
    expect(MAX_QUESTION_BODY).toBe(1000)
    expect(MAX_REPLY_BODY).toBe(1000)
    expect(MAX_MATCH_OPPONENT).toBe(120)
    expect(MAX_CHAT_MESSAGE_BODY).toBe(2000)
    expect(MAX_USER_NAME).toBe(120)
  })
})
