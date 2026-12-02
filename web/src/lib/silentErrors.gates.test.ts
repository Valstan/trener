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

// ─── Гейт «ошибка не теряется по дороге» ─────────────────────────────────────
//
// Класс дефекта (промт КАРМАНА #693): `catch { return NextResponse.json(...) }` —
// ошибка поймана и превращена в ответ клиенту, но её ПРИЧИНА не попала никуда:
// ни в журнал, ни в тело ответа. Для маршрута «назначить родителя» это значило,
// что сбой базы выглядел как «заявка не найдена» (404) — а по журналу нельзя
// было отличить «нет такого id» от «упала база».
//
// ПРАВИЛО: пойманная ошибка не должна теряться.
//   • ошибка ПОИМЕНОВАНА (`catch (err)`) — её имя обязано встречаться в теле
//     catch'а: её записали в журнал, пробросили, или передали куда-то
//     (например, в разбор публичной ошибки Payload). Имя не упомянули —
//     ошибка выброшена;
//   • ошибка НЕ ПОИМЕНОВАНА (`catch {`) — тело обязано писать в журнал;
//   • исключение — штатный отказ, где логировать нечего («нет записи», «нет
//     доступа», «неверный пароль»): он помечается комментарием «ожидаемо».
//
// Старый гейт (выше) ловил только `.catch(() => {})` — пустой обработчик у
// промисов. Форма «catch, который возвращает ответ» — другая, и в тот гейт
// она не попадала.

// Маршруты — область этого гейта (серверный код, который отвечает клиенту).
const routes = (): { rel: string; code: string }[] =>
  walk(join(SRC, 'app'))
    .filter((file) => file.endsWith('route.ts'))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))

// Тело catch-блока: от открывающей скобки до парной закрывающей.
const catchBodies = (code: string): { body: string; raw: string; name: string | null }[] => {
  const out: { body: string; raw: string; name: string | null }[] = []
  const re = /catch\s*(?:\(\s*(\w+)\s*\))?\s*\{/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const open = code.indexOf('{', match.index)
    let depth = 0
    let end = open
    for (; end < code.length; end++) {
      if (code[end] === '{') depth++
      else if (code[end] === '}') {
        depth--
        if (depth === 0) break
      }
    }
    out.push({
      body: code.slice(open + 1, end),
      raw: code.slice(match.index, end + 1),
      name: match[1] ?? null,
    })
    re.lastIndex = end + 1
  }
  return out
}

// Запись причины в журнал (console.error/warn/log, payload.logger.*).
const HAS_LOG = /console\.(error|warn|log)\s*\(|logger\.(error|warn|info|log)\s*\(/

// Пометка штатного отказа: логировать нечего и незачем.
const EXPECTED_MARK = /ожидаемо/

describe('ошибка не теряется по дороге (ADR-0011)', () => {
  it('пойманная ошибка либо используется, либо записана в журнал — либо отказ помечен «ожидаемо»', () => {
    const offenders: string[] = []
    for (const { rel, code } of routes()) {
      for (const { body, raw, name } of catchBodies(code)) {
        if (name) {
          // Ошибка ПОИМЕНОВАНА: имя обязано встретиться в теле catch'а.
          if (!new RegExp(`\\b${name}\\b`).test(body)) offenders.push(rel)
          continue
        }
        // Ошибка НЕ ПОИМЕНОВАНА: тело обязано писать в журнал — либо быть
        // пустым (разбор битого тела запроса: причина — неверный ввод, а не
        // сбой сервера), либо помеченным как штатный отказ.
        if (HAS_LOG.test(body)) continue
        if (EXPECTED_MARK.test(raw)) continue
        if (body.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '').trim() === '') continue
        offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])
  })
})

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

// ─── Гейт «сбой базы не выглядит как «не найдено»» ─────────────────────────────
//
// Класс дефекта (промт КАРМАНА #765): `findByID(...).catch(() => null)` — чтение
// записи, у которого СБОЙ БАЗЫ неотличим от «ЗАПИСИ НЕТ». Маршрут отвечал
// 404/403/409 («нет такой заявки», «не ваш ребёнок», «филиал не готов»), и по
// журналу одно от другого было не отличить: упавшая база выглядела как отказ по
// делу. Прежний гейт (выше) ловил только try/catch — форму с промисом он не видел.
//
// КАНОН чтения записи в маршруте: `disableErrors: true` — «нет такой записи» это
// null (штатный ответ маршрута), а сбой базы — исключение: оно уходит в catch
// маршрута, где причина пишется в журнал, а клиент получает 500.
//
// Область гейта — МАРШРУТЫ (app/**/route.ts): они отвечают статусом, и «нет
// записи» там — бизнес-ответ. Страницы (app/**/page.tsx) отвечают 404-страницей
// и на обогащающих чтениях деградируют тихо (группа/родитель для подписей) —
// это отдельное правило, оно не входит сюда.

/** Аргументы вызова findByID в коде + имя переменной, куда результат положен. */
const readCalls = (code: string): { args: string; varName: string | null; end: number }[] => {
  const out: { args: string; varName: string | null; end: number }[] = []
  const re = /findByID\(\{([\s\S]{0,600}?)\}\)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const before = code.slice(Math.max(0, match.index - 140), match.index)
    const name = /const\s+(\w+)\s*=\s*(?:await\s+)?[\w.]*$/.exec(before)
    out.push({ args: match[1], varName: name ? name[1] : null, end: match.index + match[0].length })
  }
  return out
}

describe('сбой базы не выглядит как «не найдено» (промт КАРМАНА #765)', () => {
  it('чтение записи в маршруте не глотает сбой базы молча', () => {
    const offenders: string[] = []
    for (const { rel, code } of routes()) {
      const stripped = stripComments(code)
      for (const call of readCalls(stripped)) {
        // 1. К цепочке чтения не прицеплен обработчик: `.catch(() => null)` после
        //    findByID делает сбой базы неотличимым от «записи нет».
        const after = stripped.slice(call.end, call.end + 40)
        if (/^\s*\.catch\s*\(/.test(after)) offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])
  })

  it('чтение, результат которого проверяют на null, идёт с disableErrors: true', () => {
    // Без disableErrors «нет записи» прилетает исключением, а проверка
    // `if (!doc)` — мёртвая ветка: и сбой базы, и «нет записи» уезжают в 500.
    const offenders: string[] = []
    for (const { rel, code } of routes()) {
      const stripped = stripComments(code)
      for (const call of readCalls(stripped)) {
        if (/disableErrors:\s*true/.test(call.args)) continue
        if (!call.varName) continue
        const v = call.varName
        // Результат проверяют на отсутствие: `!doc`, `doc ? … : …`, `doc === null`,
        // `doc?.field` — во всех этих формах код ждёт null.
        const nullChecked = new RegExp(
          `(?:!\\s*${v}\\b|\\b${v}\\s*\\?|\\b${v}\\s*===?\\s*null|\\b${v}\\s*!==?\\s*null)`,
        ).test(stripped.slice(call.end))
        if (nullChecked) offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])
  })
})

// ─── Гейт «сбой базы не выглядит как «не найдено» — и в серверном коде» ─────────
//
// Продолжение того же класса дефекта (промт КАРМАНА #871) на слой, который гейт
// #765 не видел: СЕРВЕРНЫЕ библиотеки и хуки (web/src/**, вне app/**/route.ts).
//
// Там чтение записи выглядело так:
//
//     const doc = await payload
//       .findByID({ collection: 'groups', id: id, depth: 0, overrideAccess: true })
//       .catch(() => null)
//
// `.catch(() => null)` СЪЕДАЛ два разных исхода: «записи нет» (штатный) и «база
// упала» (исключение). Возвращалось одно и то же — null, — и причина исчезала:
// ни в журнале, ни в ответе.
//
// Чем оборачивалось (восемь мест, все — в путях доставки и привязки):
//   • groupCoaches — сбой базы выглядел как «у группы нет тренеров»: вопрос
//     тренера или комментарий к матчу оставался БЕЗ пуша тренерам;
//   • chatRecipients — сбой базы выглядел как «группа не нашлась»: в детской
//     комнате тренеры (модерация) в адресаты не попадали;
//   • fanOutPaymentMessage — сбой базы выглядел как «платёжного диалога нет»:
//     весь фан-аут пропускался молча;
//   • sendPushToUser — сбой базы выглядел как «у адресата нет устройств»;
//   • demoFlagOfUser — сбой базы выглядел как «пользователь живой»;
//   • resolvePlayerBranch — сбой базы выглядел как «группа не нашлась»;
//   • peekInviteToken / linkPlayerToUser — сбой базы выглядел как «приглашение
//     недействительно».
//
// КАНОН (lib/dbRead.ts): чтение идёт с `disableErrors: true` — «записи нет» это
// null (штатно, в журнал не пишется), а сбой базы — исключение, и причина
// ПИШЕТСЯ В ЖУРНАЛ. Возвращаемое значение — то же (null), то есть внешнее
// поведение не меняется; меняется только то, что видно в журнале.
//
// Приёмка мутационная: вернуть в любой серверный файл `.catch(() => null)` на
// чтении записи — этот тест обязан покраснеть.

const DB_READ_HOME = 'lib/dbRead.ts'

/** Обработчик, который глотает сбой чтения в «нет ничего». */
const FALSY_CATCH = /\.catch\(\s*(?:\(\s*\)\s*)?=>\s*(?:null|undefined)\s*\)/

/** Чтения базы (одна запись или список) с их позициями в коде. */
const dbReads = (code: string): { args: string; end: number }[] => {
  const out: { args: string; end: number }[] = []
  const re = /(?:\.findByID|\.find)\(\{/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    // Тело аргументов — до парной скобки объекта.
    let depth = 0
    let end = match.index + match[0].length - 1
    for (; end < code.length; end++) {
      if (code[end] === '{') depth++
      else if (code[end] === '}') {
        depth--
        if (depth === 0) break
      }
    }
    out.push({ args: code.slice(match.index + match[0].length - 1, end + 1), end: end + 1 })
    re.lastIndex = end + 1
  }
  return out
}

describe('сбой чтения записи в серверном коде не теряется (промт КАРМАНА #871)', () => {
  it('чтение записи не глотает сбой базы в «нет ничего»', () => {
    const offenders: string[] = []
    for (const { rel, code } of sources()) {
      if (rel === DB_READ_HOME) continue // сам канон — эталон
      const stripped = stripComments(code)
      for (const read of dbReads(stripped)) {
        // Обработчик сразу после чтения: `.catch(() => null)`.
        const after = stripped.slice(read.end, read.end + 60)
        if (FALSY_CATCH.test(after)) offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])
  })

  it('канон чтения записи жив: причина сбоя пишется в журнал, «нет записи» — тихий null', () => {
    // Гейт на живой канон: если правило перестанет логировать, тест обязан упасть
    // (как в гейте пуш-рассылки выше).
    const code = readFileSync(join(SRC, 'lib', 'dbRead.ts'), 'utf8')
    expect(code).toMatch(/payload\.logger\.error\(/)
    expect(code).toMatch(/disableErrors:\s*true/)
  })
})
