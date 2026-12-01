import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «ошибка не глотается молча» (ADR-0011: правило — в одном месте).
//
// Класс дефекта: `.catch(() => {})` — обработчик, который ПРОГЛАТЫВАЕТ ошибку без следа.
// В путях доставки это стоило двух реальных потерь:
//   • в lib/push/send.ts — падение записи `lastSuccessAt`/`failureCount` и падение
//     удаления мёртвой подписки не попадали ни в один лог: устройство молча
//     переставало быть наблюдаемым, а мёртвый адрес оставался в Devices и
//     обстреливался КАЖДЫМ пушем (бесконечный цикл отказа, невидимый по журналу);
//   • в app/(frontend)/cron/rsvp-reminders — падение записи отметки «напоминание
//     отправлено» (а это ключ дедупа!) не логировалось: следующий прогон присылал
//     те же напоминания тем же родителям (дубль пользователю), и понять по журналу,
//     откуда дубль взялся, было нельзя.
//
// Правило: на СЕРВЕРНОМ коде ошибка либо не гасится вовсе, либо попадает в лог.
// Молчание разрешено только в клиентских компонентах (fire-and-forget вызовы индикатора
// «прочитано»: там нет ни журнала сервера, ни последствий для данных) — они не в
// области гейта.
//
// Область гейта — серверный TypeScript проекта (web/src/**/*.ts). Клиентские
// компоненты — .tsx, поэтому в область не попадают; тестовые файлы исключены
// (тест низкого уровня имеет право звать низкоуровневые функции напрямую).

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'silentErrors.gates.test.ts'

const walk = (dir: string): string[] => {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (entry.name.endsWith('.ts')) out.push(full)
  }
  return out
}

const sources = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))

// Комментарии вырезаются ДО проверки: иначе гейт цепляет исторические упоминания
// (`.catch(() => {})` в тексте комментария — это описание дефекта, а не сам дефект).
// Ложное срабатывание хуже отсутствия гейта (правило репозитория), поэтому строка
// разбирается с учётом строковых литералов: 'https://…' внутри строки не считается
// началом комментария.
const stripComments = (code: string): string => {
  let out = ''
  let i = 0
  let state: 'code' | 'line' | 'block' | 'single' | 'double' | 'template' = 'code'
  while (i < code.length) {
    const ch = code[i]
    const next = code[i + 1]
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        state = 'line'
        out += '  '
        i += 2
        continue
      }
      if (ch === '/' && next === '*') {
        state = 'block'
        out += '  '
        i += 2
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        state = ch === "'" ? 'single' : ch === '"' ? 'double' : 'template'
      }
      out += ch
      i++
      continue
    }
    if (state === 'line') {
      if (ch === '\n') state = 'code'
      out += ch === '\n' ? '\n' : ' '
      i++
      continue
    }
    if (state === 'block') {
      if (ch === '*' && next === '/') {
        state = 'code'
        out += '  '
        i += 2
        continue
      }
      out += ch === '\n' ? '\n' : ' '
      i++
      continue
    }
    // Строковый литерал: экранированный символ пропускаем целиком.
    if (ch === '\\') {
      out += '  '
      i += 2
      continue
    }
    if (
      (state === 'single' && ch === "'") ||
      (state === 'double' && ch === '"') ||
      (state === 'template' && ch === '`')
    ) {
      state = 'code'
    }
    out += ch === '\n' ? '\n' : ' '
    i++
  }
  return out
}

// Обработчик без тела: `.catch(() => {})`, `.catch((e) => {})`, `.catch(function () {})`.
// `.catch(() => null)` — НЕ пустой обработчик: это осознанный «не нашлось → null»,
// он в проекте сотни раз и ошибку не глотает (значение уходит в вызывающий код).
const EMPTY_HANDLER =
  /\.catch\(\s*(?:\(\s*[\w\s]*\)\s*=>|function\s*\([^)]*\)\s*)\s*\{\s*\}\s*\)/g

describe('ошибка не глотается молча (ADR-0011)', () => {
  it('на серверном коде нет обработчика, который проглатывает ошибку без следа', () => {
    const offenders = sources()
      .filter(({ code }) => {
        EMPTY_HANDLER.lastIndex = 0
        return EMPTY_HANDLER.test(stripComments(code))
      })
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('канон пуш-рассылки логирует ошибку отправки, а не роняет вызывающего', () => {
    const code = readFileSync(join(SRC, 'lib', 'push', 'fanout.ts'), 'utf8')
    expect(code).toMatch(/logger\.error\(/)
    expect(code).toMatch(/pushErr/)
  })

  it('в путях доставки ошибка записи диагностики видна в журнале', () => {
    // Регресс на конкретные места чинимого: без метки в журнале сбой записи
    // неотличим от «устройства просто не работает».
    const send = readFileSync(join(SRC, 'lib', 'push', 'send.ts'), 'utf8')
    expect(send).toMatch(/logger\.error\(/)
    expect(send).toMatch(/\[push\]/)

    const cron = readFileSync(
      join(SRC, 'app', '(frontend)', 'cron', 'rsvp-reminders', 'route.ts'),
      'utf8',
    )
    expect(cron).toMatch(/logger\.error\(/)
    expect(cron).toMatch(/\[cron\/rsvp\]/)
  })
})
