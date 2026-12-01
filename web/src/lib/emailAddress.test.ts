import { describe, expect, it } from 'vitest'

import { looksLikeEmail } from './emailAddress'

// Канон «похоже на адрес почты» (ADR-0011). Правило было в трёх местах (приглашение
// сотрудника, email родителя в CSV, саморегистрация) — теперь одно.
//
// Проверка НАМЕРЕННО нестрогая: её смысл — не пустить в очередь отправки заведомый
// мусор. Настоящая проверка адреса — само письмо. Поэтому «почти-email» проходит,
// а бессмыслица — нет.

describe('looksLikeEmail', () => {
  it.each(['a@b.ru', 'ivan.petrov@example.com', 'a@b.c'])('похоже на адрес: %s', (v) => {
    expect(looksLikeEmail(v)).toBe(true)
  })

  it.each([
    '',
    'нет@',
    '@нет.ру',
    'a@b', // нет домена верхнего уровня
    'a b@c.ru', // пробел
    'a@b c.ru', // пробел в домене
    'a@@b.ru',
  ])('не похоже на адрес: %s', (v) => {
    expect(looksLikeEmail(v)).toBe(false)
  })
})
