import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { serverBase } from './serverBase'

// Канон «база сервера для ссылок» (ADR-0011). Правило было скопировано в четыре
// места (письмо входа, join-ссылка импорта, join-ссылка по запросу персонала,
// ссылки сида) — теперь одно.

const ENV = 'NEXT_PUBLIC_SERVER_URL'

let original: string | undefined

beforeEach(() => {
  original = process.env[ENV]
})

afterEach(() => {
  // Reflect.deleteProperty, а не `delete process.env[ENV]`: оператор delete над
  // индексом без `noUncheckedIndexedAccess` не проходит typecheck, а присваивание
  // undefined запишет в env строку «undefined».
  if (original === undefined) Reflect.deleteProperty(process.env, ENV)
  else process.env[ENV] = original
})

describe('serverBase', () => {
  it('без env — локальный стенд', () => {
    Reflect.deleteProperty(process.env, ENV)
    expect(serverBase()).toBe('http://localhost:3000')
  })

  it('пустой env — тоже дефолт (не пустая база)', () => {
    process.env[ENV] = ''
    expect(serverBase()).toBe('http://localhost:3000')
  })

  it('env — публичный адрес школы', () => {
    process.env[ENV] = 'https://школа.рф'
    expect(serverBase()).toBe('https://школа.рф')
  })

  it('хвостовые слэши отбрасываются (иначе в ссылке будет «//»)', () => {
    process.env[ENV] = 'https://школа.рф///'
    expect(serverBase()).toBe('https://школа.рф')
  })
})
