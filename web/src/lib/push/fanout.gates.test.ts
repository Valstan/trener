import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «канон правила — в одном месте» (ADR-0011) для ПУШ-РАССЫЛКИ.
//
// Правило «разослать пуш адресатам и не уронить вызывающего» было скопировано в
// двенадцать мест (восемь фан-аутов + четыре маршрута), и копии разошлись: четыре
// места глотали ошибку отправки МОЛЧА (`.catch(() => {})`) — сбой не попадал ни в
// один лог, и по журналу нельзя было понять, дошло ли уведомление.
//
// Канон — lib/push/fanout.ts (pushToUser / pushToUsers). Возврат сырого вызова
// sendPushToUser( где угодно, кроме канона, обязан покраснить этот тест.
//
// Тестовые файлы исключены: тест low-level функции имеет право звать её напрямую
// (lib/push/consentDelivery.test.ts проверяет именно фильтр согласия).

const SRC = fileURLToPath(new URL('../..', import.meta.url)) // web/src
const SELF = 'fanout.gates.test.ts'
const FANOUT_HOME = 'lib/push/fanout.ts'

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

const sources = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))

// Вызов (а не упоминание в комментарии): после имени — открытая скобка.
// Определение `export const sendPushToUser = async (` под правило не попадает.
const callsRawSend = (code: string): boolean => /sendPushToUser\s*\(/.test(code)

describe('канон пуш-рассылки — в одном месте (ADR-0011)', () => {
  it('сырой вызов sendPushToUser( есть только в каноне — lib/push/fanout.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== FANOUT_HOME)
      .filter(({ code }) => callsRawSend(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('канон на месте и им пользуются (фан-ауты и маршруты идут через него)', () => {
    const code = readFileSync(join(SRC, ...FANOUT_HOME.split('/')), 'utf8')
    expect(code).toMatch(/export const pushToUsers\b/)
    expect(code).toMatch(/export const pushToUser\b/)
  })

  it('в каноне ошибка не глотается молча — она попадает в лог', () => {
    const code = readFileSync(join(SRC, ...FANOUT_HOME.split('/')), 'utf8')
    expect(code).toMatch(/logger\.error\(/)
  })
})
