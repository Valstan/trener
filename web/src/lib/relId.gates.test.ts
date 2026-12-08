import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { sameId } from './relId'

// Гейт «сравнение id'ов — по канону» (ADR-0011: одно правило — одно место).
//
// Правило проекта объявлено в docs/project-lens.md: «сравнение id'ов — числовое»
// (промт КАРМАНА #1360), и канон для него — `lib/relId.ts` (`sameId`).
//
// Что было не так. Канон объявлен, а КОД ему не следовал: сравнение id'ов было
// написано ещё в ПЯТНАДЦАТИ местах, и форм у него было пять:
//
//   • `String(a) !== String(b)` — своя форма канона, мимо него (4 места);
//   • `Number(a) === Number(b)` — форма ЛОЖЕ канона: Number() сводит представления
//     к числу, и '07' выглядел как 7, а пустая строка — как 0 (1 место);
//   • `list.includes(id)` — строгое сравнение: 6 ≠ '6' (5 мест);
//   • `a !== b` / `a === b` на «сырых» id'ах — строгое сравнение (5 мест).
//
// Расхождение форм — не стилистика. Строгие копии стоят в РЕШЕНИЯХ ЗАПИСИ
// (реквизиты филиала, запись оплаты, подпись документа, объявление, платёжный
// диалог, перевод ребёнка, приглашение сотрудника, владение уведомлением), а
// канон — в чтении. То есть одно и то же правило «это мой id?» могло ответить
// «да» при записи и «нет» при чтении.
//
// И сам канон был неполным: `sameId` сравнивал через `String(a) === String(b)`, а
// `String({ id: 7 })` — это '[object Object]'. То есть ДВЕ РАЗНЫЕ связи выглядели
// ОДНИМ id: `sameId({ id: 7 }, { id: 8 })` давал true. Для правила «эта связь — та
// же?» это ложное совпадение — гейт, построенный на `sameId`, разрешил бы чужую
// связь. Теперь объект сравнивается по своему `.id`.
//
// Промт КАРМАНА #1460 — последние остатки. Правило «сравнение id'ов — числовое»
// (docs/project-lens.md) объявляло канон `lib/relId.ts`, но канон РАЗБОРА связи
// (`relId`) кое-где подставляли прямо в СРАВНЕНИЕ — мимо канона СРАВНЕНИЯ
// (`sameId`):
//
//   • `relId(a) === b` — левая часть приведена к числу, а правая сравнивается
//     «как есть»: строка с числом выглядит чужим id (7 мест);
//   • `relId(a) === relId(b)` — обе части приведены, но сравнение всё равно идёт
//     мимо `sameId`, а значит «нет связи с обеих сторон» считается совпадением
//     (а канон говорит обратное: «id нет» — не совпадение).
//
// Гейт на эти формы НЕ ЛОВИЛ: он проверял только `String()`/`Number()`/`includes`.
// Возврат любой из форм выше оставался незамеченным — теперь ловится.
//
// Приёмка мутационная: вернуть любую из форм выше (String()/Number(), includes,
// «сырое» сравнение, `relId(a) === b`) — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'relId.gates.test.ts'
const CANON = 'lib/relId.ts'

/**
 * Места, которые обязаны сравнивать id'ы по канону (`sameId`).
 *
 * Список явный: сравнение id'ов — правило безоценочное («это тот же id?»), и
 * найти его в коде можно только по смыслу. Формы, которые машина узнаёт сама
 * (String()/Number(), includes по списку id'ов), проверяются глобально — ниже.
 */
const ID_COMPARE_CONSUMERS = [
  'app/(frontend)/chat/[id]/page.tsx',
  'app/(frontend)/coach/announcement/route.ts',
  'app/(frontend)/coach/announcements/AnnouncementComposer.tsx',
  'app/(frontend)/coach/legal/sign/route.ts',
  'app/(frontend)/coach/player-group/route.ts',
  'app/(frontend)/coach/staff/StaffInviteForm.tsx',
  'app/(frontend)/coach/staff/invite/route.ts',
  'app/(frontend)/parent/ask/[id]/page.tsx',
  'app/(frontend)/parent/payments/page.tsx',
  'app/(frontend)/parent/question/[id]/reply/route.ts',
  'app/(frontend)/parent/question/route.ts',
  'app/(frontend)/parent/rsvp/route.ts',
  'app/(frontend)/payment-chat/message/route.ts',
  'collections/Branches.ts',
  'collections/Consents.ts',
  'hooks/cleanupPlayerRelations.ts',
  'hooks/fanOutPaymentMessage.ts',
  'hooks/stampSubscription.ts',
  'lib/auth/invite.ts',
  'lib/import/importPlayers.ts',
  'lib/matches.ts',
  'lib/notifications/ack.ts',
]

/**
 * Списки id'ов, членство в которых проверялось через `includes`.
 *
 * Имена списков, а не «любой `.includes(`»: в проекте `.includes(` — обычный
 * приём для строк (роли, дни недели, разделители CSV, '@' в почте), и такой
 * поиск давал бы ложные срабатывания. Ложное срабатывание гейта хуже отсутствия
 * гейта (правило репозитория).
 */
const ID_LISTS = [
  'branchIds',
  'groupIds',
  'coaches',
  'parentBranchIds',
  'coachGroupIds',
  'branchGroupIds',
  'scope.groups',
  'staff.groups',
  'targets.groups',
  'targets.branches',
]

/**
 * Сравнивается ли разобранный каноном id (`relId(...)`) с чем-то ещё?
 *
 * Форма `relId(a) === b` требует знать, где кончился вызов `relId(...)` — а он
 * может содержать вложенные скобки (`relId((player as { parent?: unknown })
 * .parent)`). На регулярке это даёт катастрофический бэктрекинг (гейт падал по
 * таймауту), поэтому вызов и его закрывающая скобка ищутся РАЗБОРОМ КОДА — линейно.
 *
 * Обе стороны — «id нет» (null) — это не сравнение, а проверка наличия связи
 * (`relId(x) == null`): такая форма законная, и гейт копией правила её не считает.
 */
const COMPARISON_OPERATORS = ['===', '!==', '==', '!='] as const

/** Позиции открывающих скобок вызовов `relId(`. */
const relIdCallOpenings = (code: string): number[] => {
  const out: number[] = []
  const re = /\brelId\s*\(/g
  let m: RegExpExecArray | null
  while ((m = re.exec(code)) !== null) out.push(m.index + m[0].length - 1)
  return out
}

/** Позиция скобки, закрывающей вызов с открывающей скобкой в `open`. */
const closingParen = (code: string, open: number): number => {
  let depth = 0
  for (let i = open; i < code.length; i += 1) {
    if (code[i] === '(') depth += 1
    else if (code[i] === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return -1
}

/** Оператор сравнения сразу ПОСЛЕ `pos` (пробелы пропускаются) — или null. */
const operatorAfter = (code: string, pos: number): { op: string; at: number } | null => {
  let i = pos + 1
  while (i < code.length && /\s/.test(code[i])) i += 1
  for (const op of COMPARISON_OPERATORS) {
    if (code.startsWith(op, i)) return { op, at: i }
  }
  return null
}

/** Оператор сравнения сразу ПЕРЕД `pos` (пробелы пропускаются) — или null. */
const operatorBefore = (code: string, pos: number): { op: string; at: number } | null => {
  let i = pos - 1
  while (i >= 0 && /\s/.test(code[i])) i -= 1
  for (const op of COMPARISON_OPERATORS) {
    if (code.slice(i - op.length + 1, i + 1) === op) return { op, at: i - op.length + 1 }
  }
  return null
}

/** Операнд справа от оператора — начинается ли он с `null`/`undefined`. */
const rightOperandIsNull = (code: string, at: number, op: string): boolean =>
  /^\s*(?:null|undefined)\b/.test(code.slice(at + op.length, at + op.length + 20))

/** Операнд слева от оператора — заканчивается ли он на `null`/`undefined`. */
const leftOperandIsNull = (code: string, at: number): boolean =>
  /(^|[^\w$.])(?:null|undefined)\s*$/.test(code.slice(Math.max(0, at - 30), at))

/** Сравнивается ли `relId(...)` с чем-то ещё (см. выше). */
const comparesRelId = (code: string): boolean => {
  for (const open of relIdCallOpenings(code)) {
    const close = closingParen(code, open)
    if (close < 0) continue
    // Вызов СЛЕВА от оператора: `relId(a) === b`.
    const after = operatorAfter(code, close)
    if (after) {
      if (!rightOperandIsNull(code, after.at, after.op)) return true
      continue
    }
    // Вызов СПРАВА от оператора: `b === relId(a)`.
    const before = operatorBefore(code, open)
    if (before && !leftOperandIsNull(code, before.at)) return true
  }
  return false
}

/** Формы копии сравнения id'ов, которые узнаются машиной. */
const COPY_COMPARE_FORMS: { form: string; test: (code: string) => boolean }[] = [
  {
    form: 'String(a) === String(b)',
    test: (code) => /String\s*\(\s*[\w.]+\s*\)\s*(?:===|!==)\s*String\s*\(/.test(code),
  },
  {
    form: 'Number(a) === Number(b)',
    test: (code) => /Number\s*\(\s*[\w.]+\s*\)\s*(?:===|!==)\s*Number\s*\(/.test(code),
  },
  {
    // Промт КАРМАНА #1460: id, разобранный каноном, сравнивался с «сырым»
    // значением — левая часть приведена к числу, а правая сравнивалась как есть.
    form: 'relId(a) === b',
    test: comparesRelId,
  },
  {
    // Там же: `relId(a) === relId(b)` — обе части приведены, но сравнение идёт
    // мимо `sameId`, а «нет связи с обеих сторон» считается совпадением.
    form: 'b === relId(a)',
    test: comparesRelId,
  },
]

/** Членство в списке id'ов через `includes` — строгая форма сравнения. */
const idListIncludes = new RegExp(
  `(?:^|[^\\w.$])(?:${ID_LISTS.map((name) => name.replace('.', '\\.')).join('|')})\\s*\\.\\s*includes\\s*\\(`,
)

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
 * Исходники проекта — читаются ОДИН раз на прогон: гейт проходит по ним
 * несколько раз (по форме на форму), и перечитывать сотни файлов каждый раз
 * не нужно.
 */
let cachedSources: { rel: string; code: string }[] | null = null

const sources = (): { rel: string; code: string }[] => {
  if (!cachedSources) {
    cachedSources = walk(SRC)
      .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
      .filter((file) => !file.endsWith(SELF))
      .map((file) => ({
        rel: relative(SRC, file).split(sep).join('/'),
        code: readFileSync(file, 'utf8'),
      }))
  }
  return cachedSources
}

const read = (relPath: string): string => readFileSync(`${SRC}/${relPath}`, 'utf8')

/**
 * Комментарии вырезаются ДО проверки: гейт ищет КОД, а не упоминание правила в
 * тексте (описание формы в комментарии — не сама форма).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('канон сравнения id\'ов (ADR-0011)', () => {
  it('канон на месте: web/src/lib/relId.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const sameId')
    // Литерал с именем разбора связи здесь намеренно не пишется: гейт
    // canonRules.gates.test.ts ищет определение разбора связи ровно в одном месте
    // и принимает такой текст за второе определение. Проверяем форму вызова,
    // а не имя переменной.
    expect(code).toMatch(/\brelId\b\s*=\s*\(/)
  })

  it('канон не путает РАЗНЫЕ объекты связей', () => {
    // Дефект, из-за которого правило было неполным: String({ id: 7 }) — это
    // '[object Object]', и две разные связи выглядели одним id.
    expect(sameId({ id: 7 }, { id: 8 })).toBe(false)
    expect(sameId({ id: 7 }, { id: 7 })).toBe(true)
  })

  it('объект связи сравнивается по своему id', () => {
    expect(sameId({ id: 7 }, 7)).toBe(true)
    expect(sameId(7, { id: 7 })).toBe(true)
    expect(sameId({ id: '7' }, 7)).toBe(true)
  })

  it('«id нет» — не совпадение (даже с другим «id нет»)', () => {
    expect(sameId({}, {})).toBe(false)
    expect(sameId({ id: undefined }, { id: undefined })).toBe(false)
    expect(sameId([], [])).toBe(false)
    expect(sameId('', '')).toBe(false)
  })

  it.each(ID_COMPARE_CONSUMERS)('$file сравнивает id по канону id\'ов', (file) => {
    const code = stripComments(read(file))
    // Именно ВЫЗОВ, а не упоминание: вернуть копию сравнения — и вызова не станет.
    expect(code, `${file}: сравнение id'ов мимо канона (lib/relId.ts, sameId)`).toMatch(
      /sameId\s*\(/,
    )
    // Членство в списке id'ов через includes — строгая форма (6 ≠ '6').
    expect(code, `${file}: членство в списке id'ов посчитано строго`).not.toMatch(
      /\.includes\s*\(/,
    )
  })

  it.each(COPY_COMPARE_FORMS)(
    'своей формы сравнения id\'ов ($form) в проекте нет',
    (copy) => {
      const offenders = sources()
        // Канон исключён: `sameId` САМ сравнивает по строке — это и есть правило.
        .filter(({ rel }) => rel !== CANON)
        .filter(({ code }) => copy.test(stripComments(code)))
        .map(({ rel }) => rel)
      expect(offenders).toEqual([])
    },
    // Тест проходит по ВСЕМ файлам проекта — на локальной машине это секунды,
    // а дефолтный таймаут vitest — 5 с: гейт должен иметь запас, а не висеть
    // на грани.
    30_000,
  )

  it('членства в списках id\'ов через includes в проекте нет', () => {
    const offenders = sources()
      .filter(({ code }) => idListIncludes.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('запись читается по id, разобранному каноном, а не через Number()', () => {
    // `id: Number(x)` — своя копия разбора id при чтении записи: нечисловая
    // строка даёт NaN, и запрос в базу уходит с NaN (чтение падает — причина в
    // журнале, но «пользователя нет» превращается в ошибку). Канон разбора
    // связи — lib/relId.ts (`relId`): пусто или нечисловой id → null, то есть
    // штатное «записи нет».
    //
    // Именно так было в lib/push/owners.ts (`demoFlagOfUser`): id приводился к
    // числу мимо канона (промт КАРМАНА #1453).
    const offenders = sources()
      .filter(({ code }) => /id:\s*Number\s*\(/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('демо-признак пользователя по id читается через канон (lib/push/owners.ts)', () => {
    const code = stripComments(read('lib/push/owners.ts'))
    expect(code, 'демо-признак читается мимо канона разбора id').toContain('relId(')
  })
})
