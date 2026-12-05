import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «канон правила — в одном месте» (ADR-0011).
//
// Копии правил расходятся — ровно на этом и ловится гейт:
//   • разбор связи в одной копии приводит строковый id к числу, в другой — нет
//     (сравнение «число === строка» → ложный отказ по доступу/привязке);
//   • адрес клиента в одной копии берётся с КОНЦА цепочки x-forwarded-for (тот, что
//     дописал прокси), в другой — с НАЧАЛА (клиентский, подделываемый: подделка даёт
//     новый бакет лимита на каждый запрос — полный обход ограничения частоты).
//
// Приёмка мутационная: вернуть локальную копию relId/clientIp или свой разбор связи
// в любом файле — этот тест обязан покраснеть.
const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'canonRules.gates.test.ts'

const REL_ID_HOME = 'lib/relId.ts'
const CLIENT_IP_HOME = 'lib/requestMeta.ts'
const COACHES_HOME = 'lib/coaches.ts'
const CLEANUP_HOME = 'hooks/cleanupRelations.ts'
const SERVER_BASE_HOME = 'lib/serverBase.ts'
const EMAIL_ADDRESS_HOME = 'lib/emailAddress.ts'
const FORMAT_DATE_HOME = 'lib/formatDate.ts'
const SITE_URL_HOME = 'lib/site.ts'
const OWNERS_HOME = 'lib/push/owners.ts'
const PLAYER_BRANCH_HOME = 'lib/playerBranch.ts'
const VALUES_HOME = 'lib/values.ts'
const CONSENT_HOME = 'lib/consent.ts'
const GROUP_CHILDREN_HOME = 'lib/groupChildren.ts'
const MATCHES_HOME = 'lib/matches.ts'
const PUSH_OWNERS_HOME = 'lib/push/owners.ts'
const AUTHOR_ROLE_HOME = 'lib/authorRole.ts'
const AUTHOR_NAME_HOME = 'lib/authorName.ts'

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

// Дерево читается ОДИН раз на запуск тест-файла: содержимое исходников во время
// прогона не меняется, а каждый тест раньше перечитывал всю папку заново — на
// полном прогоне (140 файлов, параллельно) один из тестов успевал превысить
// таймаут в 5 с, и гейт краснел на ПРАВИЛЬНОМ коде. Кэш ничего не меняет в том,
// что гейт проверяет: он читает те же файлы, просто один раз.
let cachedSources: { rel: string; code: string }[] | null = null

const allSources = (): { rel: string; code: string }[] => {
  if (!cachedSources) {
    cachedSources = walk(SRC).map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))
  }
  return cachedSources
}

const sources = (): { rel: string; code: string }[] =>
  allSources().filter(({ rel }) => !rel.endsWith(SELF))

/**
 * Исходники без тестов — для проверок «инлайновой копии правила нет».
 *
 * Тест-файлы исключены СОЗНАТЕЛЬНО: тест вправе проверять форму строки своими
 * словами (например, что ссылка `mailto:` — это адрес с @ и без пробелов), и такая
 * проверка не является копией правила. Копия правила в ПРОДАКШН-коде — вот что ловим.
 */
const prodSources = (): { rel: string; code: string }[] =>
  sources().filter(({ rel }) => !rel.endsWith('.test.ts') && !rel.endsWith('.test.tsx'))

/**
 * Комментарии вырезаются ДО проверки: иначе гейт цепляет исторические упоминания
 * (описание дефекта в комментарии — не сам дефект). Ложное срабатывание хуже
 * отсутствия гейта.
 *
 * Строковые литералы не разбираются — «//» внутри строки (например, в URL) может
 * съесть остаток строки. Для гейта это безопасно: он ищет ПРОПУСК проверки, а не
 * ошибку компиляции, и лишний пропуск лучше ложной тревоги.
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Инлайновая копия проверки «похоже на адрес», записанная НЕ regex-литералом,
 * а вызовом строкового метода с «@»: `x.includes('@')`, `x.indexOf('@')`.
 *
 * Это та же копия правила, что в каноне, — просто в другом синтаксисе, поэтому
 * гейт на regex-литерал её не видел (промт КАРМАНА #537).
 */
const INLINE_AT_CHECK = /(?:includes|indexOf|lastIndexOf)\s*\(\s*['"`]@['"`]\s*\)/

/**
 * Инлайновая копия правила «кто персонал»: `isOwner(user) || adminBranchId(user) != null`.
 *
 * Владелец сети ИЛИ админ филиала (в т.ч. демо-варианты). Копия этой связки
 * стояла в четырёх местах, и в одном из них (комментарий к матчу) админа филиала
 * забыли: он получал 403 по форме, которую ему показали.
 */
const INLINE_STAFF_PREDICATE = /isOwner\s*\(\s*[\w.]+\s*\)\s*\|\|\s*adminBranchId\s*\(/

/**
 * Инлайновая копия правила «роль автора»: разбор ролей тернарной цепочкой
 * (`isOwner(user) ? 'staff' : isCoach(user) ? 'coach' : …`).
 *
 * Ловится по началу цепочки — ветке владельца сети: она была в чате и в
 * комментариях к матчу, и обе разошлись с каноном.
 */
const INLINE_AUTHOR_ROLE = /isOwner\s*\(\s*[\w.]+\s*\)\s*\?/

/** Места, которые ДОЛЖНЫ читать правило роли автора из канона. */
const AUTHOR_ROLE_CONSUMERS = [
  'app/(frontend)/chat/message/route.ts',
  'app/(frontend)/match/comment/route.ts',
  'app/(frontend)/payment-chat/message/route.ts',
  'app/(frontend)/chat/page.tsx',
  'app/(frontend)/coach/payments/page.tsx',
]

/**
 * Места, которые ДОЛЖНЫ читать правило имени автора из канона: подпись автора в
 * НЕИЗМЕНЯЕМОМ сообщении (снимок `authorName`).
 */
const AUTHOR_NAME_CONSUMERS = [
  'app/(frontend)/chat/message/route.ts',
  'app/(frontend)/match/comment/route.ts',
  'app/(frontend)/payment-chat/message/route.ts',
]

/**
 * Инлайновая копия правила демо-изоляции адресатов: сравнение «природа адресата =
 * природа источника», написанное мимо канона (lib/push/owners.ts).
 *
 * Две формы копии:
 *   • where-клоза `demo: { equals: <не-литерал> }` — признак источника в запросе;
 *   • сравнение `u.demo !== <признак источника>` / `u.demo === …`.
 *
 * Литерал `demo: { equals: true }` — НЕ копия: это обычный фильтр «только демо»,
 * а не сравнение с природой источника.
 */
const INLINE_NATURE_COMPARE = /\.demo\s*(?:===|!==)/

/**
 * Есть ли в коде where-клоза `demo: { equals: <не-литерал> }`.
 *
 * Значение вырезается и сверяется КОДОМ, а не regexp'ом с negative lookahead:
 * в lookahead `\\s*` откатывается назад, и «equals: true» проходит как «не
 * литерал» (проверено: гейт ловил demo/login и seedDemo — а там ровно «true»).
 */
const hasInlineNatureWhere = (code: string): boolean => {
  const re = /demo:\s*\{\s*equals:\s*([^}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const value = match[1].trim()
    if (value !== 'true' && value !== 'false') return true
  }
  return false
}

/**
 * Свой разбор связи id в ternar'е: `typeof x === 'object' ? … x.id : …`.
 *
 * Разбор окна сделан по строкам, а не одним regexp'ом по всему файлу: иначе гейт
 * цепляет соседний код (страница с `thread.parent.name`, `id: String(m.id)` и т.п.) —
 * ложное срабатывание хуже отсутствия гейта.
 */
const hasInlineIdParse = (code: string): boolean => {
  const re = /typeof\s+[\w.]+\s*===\s*'object'/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    // Окно: до ближайшей пустой строки или `;` (иначе — не больше 200 символов).
    const rest = code.slice(match.index, match.index + 200)
    const stop = rest.search(/;\s|\n\s*\n/)
    const window = stop === -1 ? rest : rest.slice(0, stop)
    // Тернарный оператор: не `?.` и не `??`.
    const q = /(?<![?.])\?(?![?.])/.exec(window)
    if (!q) continue
    const lines = window.slice(q.index + 1).split('\n')
    // Ветка тернара — та же строка; если строка кончилась на `?`, ветка — следующая.
    const branch = lines[0].trim().length > 0 ? lines[0] : (lines[1] ?? '')
    if (/\.id\b/.test(branch)) return true
  }
  return false
}

/**
 * Копия правила «филиал ребёнка» (филиал его группы ?? собственный филиал ребёнка):
 * файл САМ грузит группу по id И считает филиал из неё с откатом (??) — вместо
 * чтения канона (lib/playerBranch.ts).
 *
 * Два признака ВМЕСТЕ, а не по одному: откат «-1» в map-lookup'ах (страницы
 * списков оплат) — это НЕ копия правила, там другой смысл («не найдено в карте»).
 */
const hasInlinePlayerBranch = (code: string): boolean => {
  const loadsGroupById = /findByID\(\s*\{[^}]*collection:\s*'groups'/.test(code)
  const branchFallback = /relId\([^)]*\??\.branch[^)]*\)\s*\?\?/.test(code)
  return loadsGroupById && branchFallback
}

/**
 * Есть ли в коде СВОЙ find по коллекции players с фильтром только по группе.
 *
 * Ловится по форме: `collection: 'players'` внутри вызова `.find(` и рядом
 * условие `where: { group: … }` БЕЗ других условий.
 *   • составные условия (по имени+группе в сиде, по родителю+группе в вопросе) —
 *     ДРУГИЕ правила, гейт их не трогает;
 *   • удаление по группе (демо-витрина) — тоже другое правило, поэтому здесь
 *     важно, чтобы чтение шло именно через `.find(`.
 */
const hasOwnGroupChildrenQuery = (code: string): boolean => {
  const re = /collection:\s*'players'/g
  let match: RegExpExecArray | null
  while ((match = re.exec(code)) !== null) {
    const before = code.slice(Math.max(0, match.index - 80), match.index)
    if (!/\.find\(\s*\{/.test(before)) continue
    const after = code.slice(match.index, match.index + 260)
    if (/where:\s*\{\s*group\s*:/.test(after)) return true
  }
  return false
}

/**
 * Есть ли в коде СВОЯ сборка «родителей детей групп».
 *
 * Форма копии: `const <set> = new Set<number>()` и в `<set>.add(...)` кладётся
 * ИСКЛЮЧИТЕЛЬНО `x.parentId` — то есть множество родителей собрано вручную.
 *
 * Отличаем от ДРУГИХ правил: если в то же множество кладут ещё что-то
 * (`x.accountId`, `coachId`, `u.id` — набор «тренеры + родители + дети»,
 * «адресаты комментария», «адресаты чата»), это не копия правила «родители детей
 * групп», а другое правило, и гейт его не трогает.
 */
const hasOwnParentIdsSet = (code: string): boolean => {
  const decl = /const\s+(\w+)\s*=\s*new\s+Set<number>\s*\(\s*\)/g
  let match: RegExpExecArray | null
  while ((match = decl.exec(code)) !== null) {
    const name = match[1]
    const adds = code.match(new RegExp(`${name}\\.add\\s*\\(([^)]*)\\)`, 'g')) ?? []
    if (!adds.length) continue
    const onlyParents = adds.every((call) => /\w+\.parentId\b/.test(call))
    if (onlyParents) return true
  }
  return false
}

/**
 * Инлайновая копия правила «счёт матча корректен» — диапазон 0..999, написанный
 * своей строкой (как было в /coach/match и /coach/match/result).
 */
const INLINE_SCORE_RANGE =
  /Number\.isInteger\([^)]*\)\s*&&\s*[\w.]+\s*>=\s*0\s*&&\s*[\w.]+\s*<=\s*999\b/

/**
 * Инлайновая копия правила «число голов у автора» — диапазон 1..99, написанный
 * своей строкой (как было в /coach/match и /coach/match/result).
 */
const INLINE_GOALS_RANGE = /[\w.]+\.goals\s*>=\s*1\s*&&\s*[\w.]+\.goals\s*<=\s*99\b/

/**
 * Неявное приведение клиентского числа к счёту или к голам (промт КАРМАНА #1032).
 *
 * Формы, которые были в проекте:
 *   • `const scoreOur = Number(parsed.scoreOur)` — в /coach/match и
 *     /coach/match/result;
 *   • `const goals = Number(row.goals)` — в lib/matches.ts.
 *
 * `Number(null)` = 0, `Number('')` = 0, `Number(true)` = 1, `Number([3])` = 3:
 * клиентский мусор молча становился счётом — в /coach/match/result тело
 * `{"scoreOur": null}` писало матчу 0:0, и матч из расписания становился
 * «сыгранным» (а `fanOutMatchChange` слал родителям пуш «появился счёт»).
 */
const hasInlineScoreCoercion = (code: string): boolean => {
  // Приведение в присваивании: `const scoreOur = Number(x)`.
  const assign = /(?:const|let)\s+(\w+)\s*=\s*Number\s*\(/g
  let m: RegExpExecArray | null
  while ((m = assign.exec(code)) !== null) {
    if (/score|goals/i.test(m[1])) return true
  }
  // Приведение по полю: `Number(row.goals)`, `Number(parsed.scoreOur)`.
  return /Number\s*\(\s*[\w.]*\.(?:scoreOur|scoreOpponent|goals)\s*\)/.test(code)
}

/** Клиентские формы счёта и голов — их границы берутся из канона. */
const SCORE_CLIENT_FILES = [
  'app/(frontend)/coach/matches/MatchComposer.tsx',
  'app/(frontend)/coach/matches/ResultEntry.tsx',
  'app/(frontend)/coach/matches/ScorersEditor.tsx',
]

/**
 * Инлайновая копия правила «природа пользователя по его id» — чтение демо-признака
 * через findByID пользователя (как было в fanOutPaymentMessage и fanOutRegistration).
 *
 * Ловится по форме: findByID по коллекции users, id приведён к Number, ошибка
 * чтения проглочена. Другие чтения пользователя (например, lib/push/send.ts —
 * там нужен весь документ, а не только признак) под форму не попадают.
 */
const INLINE_DEMO_FLAG_READ =
  /findByID\([\s\S]{0,160}?collection:\s*'users'[\s\S]{0,160}?id:\s*Number\(/

describe('канон правил — в одном месте (ADR-0011)', () => {
  it('relId определён ровно в одном месте — lib/relId.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== REL_ID_HOME)
      .filter(({ code }) => /const\s+relId\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('clientIp определён ровно в одном месте — lib/requestMeta.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CLIENT_IP_HOME)
      .filter(({ code }) => /const\s+clientIp\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('правило «тренеры группы» живёт в одном месте — lib/coaches.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== COACHES_HOME)
      .filter(({ code }) => /const\s+groupCoachIds\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('своего разбора relationship-id (typeof … === \'object\' ? … .id : …) в проекте нет', () => {
    const offenders = sources()
      .filter(({ code }) => hasInlineIdParse(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('загрузка группы с её тренерами живёт в одном месте — lib/coaches.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== COACHES_HOME)
      .filter(({ code }) => /const\s+groupCoaches\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('правило «удалить связанные записи по полю связи» живёт в одном месте — hooks/cleanupRelations.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== CLEANUP_HOME)
      .filter(({ code }) => /const\s+deleteRelations(BestEffort|Strict)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('в хуках очистки удаление по связи делается только через канон', () => {
    // Копия правила вернулась бы сюда тихо: свой цикл payload.delete в хуке.
    // Текст комментариев не считается вызовом (нужна открытая скобка рядом).
    const offenders = sources()
      .filter(({ rel }) => rel.startsWith('hooks/'))
      .filter(({ rel }) => rel !== CLEANUP_HOME)
      .filter(({ code }) => /payload\.delete\(\{/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  // ─── Мелкие каноны (промт КАРМАНА #523) ──────────────────────────────────────
  //
  // Пять правил, каждое из которых было скопировано в несколько файлов. Копии
  // разошлись бы при первой же правке формата/дефолта — и разошлись бы тихо.
  // Ниже — и «определено ровно в одном месте», и «инлайновой копии правила нет»
  // (вторая проверка ловит возврат копии не через канон, а мимо него).

  it('база сервера для ссылок определена ровно в одном месте — lib/serverBase.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== SERVER_BASE_HOME)
      .filter(({ code }) => /const\s+serverBase\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии «базы сервера» нет (NEXT_PUBLIC_SERVER_URL || localhost)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== SERVER_BASE_HOME)
      .filter(({ code }) => code.includes("NEXT_PUBLIC_SERVER_URL || 'http://localhost:3000'"))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('публичный адрес сайта определён ровно в одном месте — lib/site.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== SITE_URL_HOME)
      .filter(({ code }) => /const\s+SITE_URL\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии публичного адреса нет (sitemap/robots читают SITE_URL)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== SITE_URL_HOME)
      .filter(({ code }) => code.includes("process.env.NEXT_PUBLIC_SERVER_URL || 'https://"))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('проверка «похоже на email» определена ровно в одном месте — lib/emailAddress.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== EMAIL_ADDRESS_HOME)
      .filter(({ code }) => /const\s+looksLikeEmail\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой проверки «похоже на email» нет (regex-литерал с @ вне канона)', () => {
    // Regex-литерал вида /^…@…/ — это и есть инлайновая копия проверки адреса.
    const offenders = prodSources()
      .filter(({ rel }) => rel !== EMAIL_ADDRESS_HOME)
      .filter(({ code }) => /\/\^[^\/\n]*@[^\/\n]*\//.test(code))
      .map(({ rel }) => rel)
      expect(offenders).toEqual([])
  })

  it('инлайновой проверки «похоже на email» нет (вызов includes с @ вне канона)', () => {
    // ДЫРА ГЕЙТА (промт КАРМАНА #537). Проверка выше ловила ТОЛЬКО regex-литерал,
    // а копию правила можно написать иначе — встроенной проверкой «есть ли @».
    // Таких копий в проекте было четыре (lib/auth/invite.ts, lib/auth/oidc.ts,
    // app/(frontend)/auth/request-login, app/(frontend)/auth/accept-invite), и все
    // они были СТРОЧЕ канона: адрес без домена и голый «@» проходили в них и
    // отвергались в канонизированных местах (саморегистрация, приглашение
    // сотрудника, CSV импорт). Гейт молчал — вернуть копию было нельзя.
    const offenders = prodSources()
      .filter(({ rel }) => rel !== EMAIL_ADDRESS_HOME)
      .filter(({ code }) => INLINE_AT_CHECK.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('правило демо-изоляции адресатов определено ровно в одном месте — lib/push/owners.ts', () => {
    // «Природа адресата = природа источника» (демо ↔ демо, живой ↔ живой).
    // Правило было написано в трёх местах, и в двух из них — НЕ написано вовсе:
    // из-за этого публичный посетитель витрины (демо-родитель) отзывом согласия
    // будил ЖИВОГО владельца пушем (D-029/#166).
    const offenders = prodSources()
      .filter(({ rel }) => rel !== OWNERS_HOME)
      .filter(({ code }) => {
        const stripped = stripComments(code)
        return hasInlineNatureWhere(stripped) || INLINE_NATURE_COMPARE.test(stripped)
      })
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('формат даты определён ровно в одном месте — lib/formatDate.ts', () => {    const offenders = sources()
      .filter(({ rel }) => rel !== FORMAT_DATE_HOME)
      .filter(({ code }) => /const\s+formatRuDate\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии длинной даты нет (toLocaleDateString ru-RU с годом)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== FORMAT_DATE_HOME)
      .filter(({ code }) =>
        code.includes("toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })"),
      )
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('формат даты со временем определён ровно в одном месте — lib/formatDate.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== FORMAT_DATE_HOME)
      .filter(({ code }) => /const\s+formatRuDateTime\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии даты со временем нет (toLocaleString ru-RU с часом и минутой)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== FORMAT_DATE_HOME)
      .filter(({ code }) =>
        code.includes("toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })"),
      )
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  // ─── Правило «филиал ребёнка» (промт КАРМАНА #548) ───────────────────────────
  //
  // Правило было написано в ПЯТИ местах (филиал записи оплаты, филиал аккаунта
  // родителя, филиал приглашения, экран оплат ребёнка, чистая часть в
  // lib/paymentBranch.ts) — своими словами и с разной формой. Копии разошлись бы
  // при первой же правке отката; новая копия вернулась бы тихо.

  it('правило «филиал ребёнка» определено ровно в одном месте — lib/playerBranch.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== PLAYER_BRANCH_HOME)
      .filter(({ code }) => /const\s+(playerBranchId|resolvePlayerBranch)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «филиал ребёнка» нет (своя загрузка группы + откат)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== PLAYER_BRANCH_HOME)
      .filter(({ code }) => hasInlinePlayerBranch(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  // ─── Три канона промта КАРМАНА #562 ─────────────────────────────────────────
  //
  // Каждый из трёх правил был написан в несколько мест, и копии разошлись по
  // форме. Копии возвращаются тихо, поэтому на каждое — машинный гейт.

  it('правило «изменилось ли значение/дата» определено ровно в одном месте — lib/values.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== VALUES_HOME)
      .filter(({ code }) => /const\s+(dateChanged|valueChanged)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «изменилась ли дата» нет (сравнение getTime() через !==)', () => {
    // Копия правила — сравнение двух getTime() в коде (как было в fanOutMatchChange).
    const offenders = prodSources()
      .filter(({ rel }) => rel !== VALUES_HOME)
      .filter(({ code }) => /getTime\(\)\s*!==/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('подсчёт активных согласий определён ровно в одном месте — lib/consent.ts', () => {
    // Фильтр «consentGiven: true» — это и есть правило «активное согласие».
    // Копия разошлась бы по форме (у экрана аккаунта фильтра не было вовсе).
    const offenders = prodSources()
      .filter(({ rel }) => rel !== CONSENT_HOME)
      .filter(({ code }) => /consentGiven\s*:\s*\{\s*equals:\s*true\s*\}/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('дети групп читаются каноном — lib/groupChildren.ts', () => {
    // Свой find по коллекции players с фильтром ТОЛЬКО по группе — это копия
    // правила «прочитать детей групп». Составные фильтры (по имени+группе в сиде,
    // по родителю+группе в вопросе) и удаления по группе — ДРУГИЕ правила, их
    // гейт не ловит.
    const offenders = prodSources()
      .filter(({ rel }) => rel !== GROUP_CHILDREN_HOME)
      .filter(({ code }) => hasOwnGroupChildrenQuery(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('правило «родители детей групп» определено ровно в одном месте — lib/groupChildren.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== GROUP_CHILDREN_HOME)
      .filter(({ code }) => /const\s+parentIdsOfGroups\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('своей сборки «родителей детей групп» в проде нет (Set, в который кладут ТОЛЬКО parentId)', () => {
    // Копия стояла в hooks/fanOutAnnouncement.ts: `new Set<number>()` + цикл
    // `if (c.parentId != null) parentIds.add(c.parentId)` — вторая реализация
    // правила, которое уже было в каноне (`parentIdsOfGroups`).
    //
    // Ловится ТОЛЬКО множество, в которое кладут ИСКЛЮЧИТЕЛЬНО parentId. Наборы
    // «смешанные» (тренеры + родители + аккаунты детей — например, в
    // fanOutMatchComment и chatRecipients) — это ДРУГИЕ правила («кому адресат»),
    // и гейт их не трогает.
    const offenders = prodSources()
      .filter(({ rel }) => rel !== GROUP_CHILDREN_HOME)
      .filter(({ code }) => hasOwnParentIdsSet(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  // ─── Два канона промта КАРМАНА #693 ─────────────────────────────────────────
  //
  // Правила были написаны в двух местах каждое — своими словами. Копии
  // разошлись бы при первой же правке диапазона, а новая копия (третий
  // маршрут / третий фан-аут) могла унаследовать не тот откат. На каждое —
  // машинный гейт, иначе копия вернётся тихо.

  it('правило «счёт матча и авторы гола» определено ровно в одном месте — lib/matches.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== MATCHES_HOME)
      .filter(({ code }) => /const\s+(parseMatchScore|parseScorerGoals|parseMatchScorers)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «счёт матча» нет (диапазон 0..999)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== MATCHES_HOME)
      .filter(({ code }) => INLINE_SCORE_RANGE.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «число голов у автора» нет (диапазон 1..99)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== MATCHES_HOME)
      .filter(({ code }) => INLINE_GOALS_RANGE.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  // ─── Границы счёта и голов — на ВСЕХ путях записи (промт КАРМАНА #1032) ───
  //
  // Правило «счёт 0..999, гол 1..99» держалось на ДВУХ маршрутах, а запись того
  // же счёта через админку и REST (PATCH /api/matches/:id) верхней границы не
  // имела вовсе: одно правило — три пути записи, а на двух из них.
  //
  // Счёт читался ещё и через неявное приведение (`Number(parsed.scoreOur)`), и
  // клиентский мусор молча становился счётом.

  it('счёт и голы не приводятся к числу на месте (неявное приведение JS)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== MATCHES_HOME)
      .filter(({ code }) => hasInlineScoreCoercion(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('канон счёта и голов на месте: границы и строгие разборы', () => {
    const code = readFileSync(join(SRC, 'lib', 'matches.ts'), 'utf8')
    expect(code).toMatch(/export const MAX_MATCH_SCORE = 999/)
    expect(code).toMatch(/export const MIN_SCORER_GOALS = 1/)
    expect(code).toMatch(/export const MAX_SCORER_GOALS = 99/)
    expect(code).toMatch(/export const parseMatchScore/)
    expect(code).toMatch(/export const parseScorerGoals/)
    // Строгий разбор: тип значения — часть контракта (никакого Number(x) в каноне).
    // Комментарии вырезаются: в каноне есть описание старой формы (`Number(parsed.scoreOur)`)
    // — это описание дефекта, а не сам дефект.
    //
    // `(?<![\w$])` — «Number(» как САМОСТОЯТЕЛЬНЫЙ вызов, а не хвост другого
    // имени: `parseIdNumber(row.playerId)` — это канон разбора идентификатора
    // (lib/clientInput.ts), а не неявное приведение счёта (промт КАРМАНА #1294).
    expect(stripComments(code)).not.toMatch(/(?<![\w$])Number\s*\(\s*(?:parsed|raw|row|body)\b/)
  })

  it('верхняя граница счёта и голов объявлена в коллекции — из канона', () => {
    // Коллекция `matches` — второй путь записи того же счёта (админка, REST).
    const code = readFileSync(join(SRC, 'collections', 'Matches.ts'), 'utf8')
    expect(code).toMatch(/max:\s*MAX_MATCH_SCORE/)
    expect(code).toMatch(/max:\s*MAX_SCORER_GOALS/)
    // Числа — из канона, а не литералы: иначе правило снова разойдётся.
    expect(code).not.toMatch(/max:\s*999\b/)
    expect(code).not.toMatch(/max:\s*99\b/)
  })

  it.each(SCORE_CLIENT_FILES)('$file берёт границы из канона, а не из литералов', (file) => {
    const code = readFileSync(`${SRC}/${file}`, 'utf8')
    expect(code).toMatch(/from '@\/lib\/matches'/)
    expect(code).not.toMatch(/max=\{999\}/)
    expect(code).not.toMatch(/max=\{99\}/)
  })

  it('клиентская форма берёт нижнюю границу голов из канона, а не из литерала', () => {
    // ScorersEditor клал нижнюю границу числом «1» собственным числом, при том что
    // MIN_SCORER_GOALS в этом же файле уже импортирован: границы формы и сервера
    // могли разойтись (и разошлись бы молча).
    const code = readFileSync(`${SRC}/app/(frontend)/coach/matches/ScorersEditor.tsx`, 'utf8')
    expect(code).toMatch(/MIN_SCORER_GOALS/)
    expect(code).not.toMatch(/Math\.max\(\s*1\s*,/)
  })

  it('формы счёта и голов проверяют границы по канону ДО отправки', () => {
    // Форма не должна отправлять значение, которое сервер отвергнет: счёт вне
    // диапазона отвечал безликим 400 («Не удалось сохранить», без причины), а
    // строка автора голов терялась на сервере МОЛЧА — тренер видел «✓ Сохранено»,
    // а гола в матче не было.
    for (const file of [
      'app/(frontend)/coach/matches/MatchComposer.tsx',
      'app/(frontend)/coach/matches/ResultEntry.tsx',
    ]) {
      const code = stripComments(readFileSync(`${SRC}/${file}`, 'utf8'))
      expect(code, `${file}: счёт не проверяется по канону`).toMatch(/parseMatchScore\(/)
      expect(code, `${file}: голы не проверяются по канону`).toMatch(/parseScorerGoals\(/)
    }
  })

  it('правило «счёт и голы» читают потребители, и их достаточно много', () => {
    // Страховка от «канон есть, а читает его один файл».
    const consumers = prodSources()
      .filter(({ rel }) => rel !== MATCHES_HOME)
      .filter(({ code }) => /parseMatchScore|parseScorerGoals|MAX_MATCH_SCORE|MAX_SCORER_GOALS/.test(code))
      .map(({ rel }) => rel)
    expect(consumers.length).toBeGreaterThanOrEqual(6)
    expect(consumers).toContain('app/(frontend)/coach/match/route.ts')
    expect(consumers).toContain('app/(frontend)/coach/match/result/route.ts')
    expect(consumers).toContain('collections/Matches.ts')
  })

  it('правило «природа пользователя по его id» определено ровно в одном месте — lib/push/owners.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== PUSH_OWNERS_HOME)
      .filter(({ code }) => /const\s+demoFlagOfUser\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «демо-признак пользователя по id» нет (findByID users + Number(id))', () => {
    // Копия правила возвращалась бы сюда тихо: третий фан-аут со своим чтением
    // пользователя. Чтение документа пользователя целиком (lib/push/send.ts) —
    // другое правило, под эту форму не попадает.
    const offenders = prodSources()
      .filter(({ rel }) => rel !== PUSH_OWNERS_HOME)
      .filter(({ code }) => INLINE_DEMO_FLAG_READ.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  // Правило «кем считается автор сообщения» (промт КАРМАНА #902) было написано в
  // ТРЁХ маршрутах — своими словами. Копии разошлись по тому, кто «персонал»: чат и
  // платёжный диалог считали админа филиала персоналом, а комментарий к матчу — нет.
  // Админ филиала открывал матч своей группы, видел форму комментария и получал
  // 403 по форме, которую ему показали.

  it('правило «роль автора» определено ровно в одном месте — lib/authorRole.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== AUTHOR_ROLE_HOME)
      .filter(({ code }) => /const\s+(authorRoleOf|isStaffUser)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «кто персонал» нет (isOwner(user) || adminBranchId(user))', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== AUTHOR_ROLE_HOME)
      .filter(({ code }) => INLINE_STAFF_PREDICATE.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «роль автора» нет (разбор ролей тернарной цепочкой)', () => {
    const offenders = prodSources()
      .filter(({ rel }) => rel !== AUTHOR_ROLE_HOME)
      .filter(({ code }) => INLINE_AUTHOR_ROLE.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(AUTHOR_ROLE_CONSUMERS)('$file читает правило роли автора из канона', (file) => {
    const code = stripComments(readFileSync(`${SRC}/${file}`, 'utf8'))
    expect(code, `${file}: правило роли автора читается не из канона`).toContain(
      '@/lib/authorRole',
    )
  })

  // Правило «как зовут автора» (промт КАРМАНА #1088) было написано в ТРЁХ
  // маршрутах — своими словами. Копии разошлись по КРАЯМ имени (платёжный диалог
  // обрезал, чат и комментарий к матчу — нет) и по ПУСТОМУ имени (имя из одних
  // пробелов считалось именем: подписью автора становилась подпись из пробела).
  //
  // Правило имеет ДВЕ половины: запись снимка (authorNameOf — три маршрута) и
  // показ подписи на экране (authorLabel — шесть мест). Обе живут в одном файле,
  // и обе половины должны остаться в нём (гейт показа — lib/threadMessages.gates.test.ts).

  it('правило «как зовут автора» определено ровно в одном месте — lib/authorName.ts', () => {
    const offenders = sources()
      .filter(({ rel }) => rel !== AUTHOR_NAME_HOME)
      .filter(({ code }) => /const\s+(authorNameOf|storedUserName|authorLabel)\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('инлайновой копии правила «как зовут автора» нет (снимок имени — своей строкой)', () => {
    // Копия правила выглядела как `clipText(user.name || …, MAX_USER_NAME)`: снимок
    // имени собирался в маршруте, а обрезка по границе — его собственным делом.
    // Теперь обрезку делает канон, и вне его `clipText` не зовётся вовсе.
    const offenders = prodSources()
      .filter(({ rel }) => rel !== AUTHOR_NAME_HOME && rel !== 'lib/clientText.ts')
      .filter(({ code }) => /clipText\s*\(/.test(stripComments(code)))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it.each(AUTHOR_NAME_CONSUMERS)('$file читает правило имени автора из канона', (file) => {
    const code = stripComments(readFileSync(`${SRC}/${file}`, 'utf8'))
    expect(code, `${file}: правило имени автора читается не из канона`).toContain(
      '@/lib/authorName',
    )
    // Граница снимка — из канона границ; маршрут её больше не знает.
    expect(code, `${file}: граница имени автора объявлена в маршруте, а не в каноне`).not.toContain(
      'MAX_USER_NAME',
    )
  })

  it('имя из внешнего профиля пишется в users.name по границе канона', () => {
    // Имя из Радара/VK — строка ЧУЖАЯ. Без границы она попадала в users.name как
    // есть, а снимок имени автора (граница 120) её тихо обрезал в каждом
    // сообщении. Пишущий путь обязан брать границу из канона.
    const code = stripComments(readFileSync(`${SRC}/lib/auth/radarLink.ts`, 'utf8'))
    expect(code).toContain('storedUserName')
    expect(code).not.toMatch(/name:\s*claims\.name\b/)
  })
})
