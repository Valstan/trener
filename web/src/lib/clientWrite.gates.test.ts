import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «клиентская запись — вердикт сервера не теряется» (ADR-0011: правило — в
// одном месте; промт КАРМАНА #1399).
//
// Класс дефекта. Запись из браузера — это ЗАПИСЬ, а не фоновая отметка. Сервер
// отказывает по делу, и отказ приходит КОДОМ ОТВЕТА (400/401/403/404/409/429/500).
// Если клиент код ответа НЕ смотрит, запись, которой нет, выглядит как запись,
// которая есть. Три экрана так и работали:
//
//   • app/(frontend)/login/LoginForm.tsx — POST /auth/request-login и
//     /auth/register: стоял голый `await fetch(...)` без проверки кода ответа.
//     Ответ 429 (лимит частоты: 5 запросов на 15 минут / на час) и обрыв сети
//     выглядели как «письмо отправлено» — письма не будет, а экран обещал;
//   • app/(frontend)/join/[token]/JoinForm.tsx — POST /auth/accept-invite: то же;
//   • app/(frontend)/components/BranchSwitcher.tsx — POST /coach/branch: отказ
//     401/500 выглядел как смена контекста — экран перерисовывался с данными
//     ПРЕЖНЕГО филиала, и владелец считал их данными нового.
//
// Плюс расхождение копий: правило «показать причину отказа из тела ответа» было
// написано в ПЯТНАДЦАТИ клиентских формах, и копии разошлись формой
// (`data.error || …`, `data.error ?? …`, `data?.error ?? …`) и разбором тела
// (`res.json()`, `res.json().catch(() => null)`). Расходились они и по главному:
// пустая причина в форме с `??` показывалась как ПУСТОЙ текст (пользователь не
// видел отказа вовсе), а в форме с `||` — как свой текст.
//
// ПРАВИЛО: у клиентской записи вердикт читается всегда. Канон — lib/clientWrite.ts
// (readVerdict — прочитать вердикт; submitJson и обёртки эндпоинтов — отправить
// запись и узнать вердикт).
//
// Гейт на клиентском слое — ПО ПРАВИЛУ, а не по подстроке «res.ok»: иначе гейт
// краснел бы на форме копии, а не на её появлении (письмо Мозгу от 04.12:
// «свой вызов этого эндпоинта есть только в каноне» — появление копии ловится
// по ПУТИ, а форма — только по форме).
//
// Приёмка мутационная:
//   • вернуть в клиентский экран голый `await fetch(...)` без чтения ответа —
//     тест обязан покраснеть и НАЗВАТЬ файл;
//   • убрать из канона чтение `res.ok` — тест обязан покраснеть;
//   • вернуть путь эндпоинта в клиентский файл — тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'clientWrite.gates.test.ts'
const CANON_HOME = 'lib/clientWrite.ts'

/** Эндпоинты, где отказ сервера терялся молча (клиентский вызов — только в каноне). */
const CANON_ENDPOINTS = [
  '/coach/branch',
  '/auth/request-login',
  '/auth/register',
  '/auth/accept-invite',
]

/**
 * Фоновые отметки: запись, ответ на которую НЕ ждут. Повтор безвреден и это
 * написано в коде — «прочитанность сверит следующий заход». Это ОСОЗНАННОЕ
 * решение, а не потеря отказа: данные отметки не показываются пользователю как
 * результат его действия.
 */
const BACKGROUND_MARKS: { file: string; marker: string; reason: string }[] = [
  {
    file: 'app/(frontend)/chat/[id]/MarkTopicRead.tsx',
    marker: '/chat/read',
    reason: 'отметка «прочитано»: идемпотентна, прочитанность сверит следующий заход',
  },
  {
    file: 'app/(frontend)/coach/question/[id]/MarkRead.tsx',
    marker: "status: 'read'",
    reason: 'отметка «прочитано»: идемпотентна, прочитанность сверит следующий заход',
  },
  {
    file: 'app/(frontend)/coach/questions/CoachQuestions.tsx',
    marker: "status: 'read'",
    reason: 'отметка «прочитано» пачкой при открытии списка: идемпотентна',
  },
  {
    file: 'app/(frontend)/parent/ParentInbox.tsx',
    marker: '/parent/seen',
    reason: 'отметка «просмотрено»: идемпотентна, очередь сверит следующий заход',
  },
]

/** Экраны, где отказ терялся молча: обязаны идти через канон. */
const CANON_SCREENS: { file: string; call: string }[] = [
  { file: 'app/(frontend)/components/BranchSwitcher.tsx', call: 'submitBranchContext(' },
  { file: 'app/(frontend)/login/LoginForm.tsx', call: 'requestLoginLink(' },
  { file: 'app/(frontend)/login/LoginForm.tsx', call: 'registerByEmail(' },
  { file: 'app/(frontend)/join/[token]/JoinForm.tsx', call: 'acceptInviteByEmail(' },
]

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

/**
 * Маска кода: комментарии и содержимое строк затираются, длина сохраняется.
 * Нужна, чтобы искать вызовы `fetch(` и присваивание результата в КОДЕ, а не в
 * комментарии (описание дефекта — не сам дефект) и не в строке (URL в строке —
 * не вызов).
 */
const codeMask = (code: string): string =>
  code.replace(
    /(\/\*[\s\S]*?\*\/|\/\/[^\n]*)|('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)/g,
    (m) => m.replace(/[^\n]/g, ' '),
  )

/**
 * Комментарии вырезаются (описание дефекта — не сам дефект). Строковые литералы
 * тут НЕ трогаются: путь эндпоинта живёт именно в строке.
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

type Source = { rel: string; code: string; mask: string }

// Дерево читается ОДИН раз на запуск тест-файла (как в canonRules.gates.test.ts):
// содержимое исходников во время прогона не меняется, а маска считается дорого.
let cachedSources: Source[] | null = null

const prodSources = (): Source[] => {
  if (!cachedSources) {
    cachedSources = walk(SRC)
      .map((file) => ({
        rel: relative(SRC, file).split(sep).join('/'),
        code: readFileSync(file, 'utf8'),
        mask: '',
      }))
      .filter(({ rel }) => rel !== SELF && !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx'))
      .map((s) => ({ ...s, mask: codeMask(s.code) }))
  }
  return cachedSources
}

/** Клиентские компоненты — слой, который целиком выпал из области гейтов. */
const clientSources = (): Source[] =>
  prodSources().filter(({ code }) => /^\s*['"]use client['"]/m.test(code))

const WRITE_METHODS = ['POST', 'PATCH', 'PUT', 'DELETE']

/** Вызов fetch в коде: текст вызова, метод, имя переменной (или null). */
type FetchCall = { text: string; method: string; assignedTo: string | null }

const fetchCalls = (code: string, mask: string): FetchCall[] => {
  const out: FetchCall[] = []
  const re = /\bfetch\s*\(/g
  let match: RegExpExecArray | null
  while ((match = re.exec(mask)) !== null) {
    const start = match.index
    const open = mask.indexOf('(', start)
    // Тело вызова — до парной скобки (по маске: длины совпадают).
    let depth = 0
    let end = open
    for (; end < mask.length; end++) {
      if (mask[end] === '(') depth++
      else if (mask[end] === ')') {
        depth--
        if (depth === 0) break
      }
    }
    const text = code.slice(start, Math.min(end + 1, code.length))
    const methodMatch = /method\s*:\s*['"`]([A-Za-z]+)['"`]/.exec(text)
    const method = methodMatch ? methodMatch[1].toUpperCase() : 'GET'

    // Кому присвоен результат: `const res = await fetch(...)`.
    const before = mask.slice(0, start).replace(/\s+$/, '')
    const withoutAwait = before.replace(/\bawait$/, '').replace(/\s+$/, '')
    const assign = /([A-Za-z_$][\w$]*)\s*=\s*$/.exec(withoutAwait)

    out.push({ text, method, assignedTo: assign ? assign[1] : null })
    re.lastIndex = end + 1
  }
  return out
}

/** Сколько раз имя встречается в коде (присваивание + использование). */
const usages = (mask: string, name: string): number => {
  const re = new RegExp(`\\b${name}\\b`, 'g')
  return (mask.match(re) ?? []).length
}

describe('клиентская запись — вердикт сервера не теряется (промт КАРМАНА #1399)', () => {
  it('в клиентском компоненте вызов записи не выбрасывает ответ сервера', () => {
    const offenders: string[] = []
    for (const { rel, code, mask } of clientSources()) {
      for (const call of fetchCalls(code, mask)) {
        if (!WRITE_METHODS.includes(call.method)) continue
        // Ответ выброшен, если результат не сохранён ИЛИ сохранён, но НИ РАЗУ
        // не прочитан: тогда вердикта на экране не будет.
        const lost = call.assignedTo == null || usages(mask, call.assignedTo) <= 1
        if (!lost) continue
        const allowed = BACKGROUND_MARKS.some(
          (mark) => mark.file === rel && call.text.includes(mark.marker),
        )
        if (!allowed) offenders.push(`${rel}: ${call.method} — ответ не прочитан`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('фоновые отметки прочтения — в списке с причиной (список не пустеет тайно)', () => {
    for (const mark of BACKGROUND_MARKS) {
      expect(mark.reason.length, mark.file).toBeGreaterThan(0)
      expect(mark.marker.length, mark.file).toBeGreaterThan(0)
    }
  })

  it('причина отказа из тела ответа читается по канону, а не вручную', () => {
    // Копия правила «показать причину отказа»: клиент САМ достаёт поле `error`
    // из тела ответа (`data.error || …`, `data?.error ?? …`, `const reason =
    // data.error`). Ловим по СУЩЕСТВУ, а не по форме: любое обращение к полю
    // `error`, кроме вызова журнала (`console.error` и т.п.). Журнал — не чтение
    // причины из ответа, поэтому на него правило не распространяется.
    const offenders: string[] = []
    for (const { rel, code, mask } of prodSources()) {
      if (rel === CANON_HOME) continue
      if (!/^\s*['"]use client['"]/m.test(code)) continue
      const re = /\.error\b/g
      let match: RegExpExecArray | null
      while ((match = re.exec(mask)) !== null) {
        const owner = /([A-Za-z_$][\w$]*)\s*$/.exec(mask.slice(0, match.index))?.[1]
        if (owner === 'console' || owner === 'logger' || owner === 'log') continue
        offenders.push(`${rel}: поле error тела ответа читается мимо канона`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('клиентский вызов эндпоинта, где отказ терялся молча, есть только в каноне', () => {
    const offenders: string[] = []
    for (const { rel, code } of prodSources()) {
      if (rel === CANON_HOME) continue
      const stripped = stripComments(code)
      for (const path of CANON_ENDPOINTS) {
        // Путь как отдельный маршрут: '/auth/accept-invite' не ловит
        // '/auth/accept-invite-session' (другой эндпоинт).
        const re = new RegExp(`${path.replace(/[/.]/g, (c) => `\\${c}`)}(?![\\w-])`)
        if (re.test(stripped)) offenders.push(`${rel}: ${path}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('экраны, где отказ терялся молча, идут через канон', () => {
    for (const screen of CANON_SCREENS) {
      const code = readFileSync(join(SRC, ...screen.file.split('/')), 'utf8')
      expect(code, screen.file).toContain(screen.call)
    }
  })

  it('канон на месте: вердикт берётся из кода ответа, обрыв сети — тоже отказ', () => {
    const code = readFileSync(join(SRC, ...CANON_HOME.split('/')), 'utf8')
    // Вердикт — по коду ответа, а не по телу.
    expect(code).toMatch(/ok:\s*res\.ok/)
    // Обрыв сети — отказ, а не «успех».
    expect(code).toMatch(/catch\s*\{[^}]*ok:\s*false/)
  })
})
