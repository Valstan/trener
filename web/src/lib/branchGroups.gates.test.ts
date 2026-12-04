import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «правило „группы филиала(ов)“ — в одном месте» (ADR-0011: одна реализация
// правила, читают все).
//
// Класс дефекта: правило «в каких группах филиала живут игроки» было написано
// служебным запросом в ЧЕТЫРЁХ местах (lib/ownerBranch.ts, lib/chatRecipients.ts,
// hooks/fanOutAnnouncement.ts, lib/demo/seedDemo.ts) — плюс канон в access/roles.ts.
// Копии совпадали с каноном по форме, поэтому расхождения не было видно; но правило
// надо было искать в пяти местах, и новая копия легко могла унаследовать не тот
// лимит, не тот `overrideAccess` или другую форму `where`.
//
// Четвёртую копию (lib/demo/seedDemo.ts) нашёл не разведчик, а ЭТОТ гейт — уже после
// того, как три другие были переведены на канон. Это и есть цена гейта: он ловит
// копию, которую человек уже не ищет.
//
// Форма копии, которую ловит гейт: служебный find по коллекции `groups`, в whose
// есть условие по полю `branch`. Именно такая форма — «правило посчитано своей
// копией».
//
// ⚠️ Что гейт НЕ считает копией: запросы «группы филиала ДЛЯ ОТОБРАЖЕНИЯ» —
// им нужны не id, а документы (имя группы) в заданном порядке, поэтому у них
// своя форма (sort + limit 200 + scoped read, без overrideAccess). Это не
// скоуп-правило, а отрисовка.
//
// Приёмка мутационная: вернуть в lib/ownerBranch.ts или lib/chatRecipients.ts
// свой запрос «groups where branch = …» — этот тест обязан покраснеть.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'branchGroups.gates.test.ts'
const CANON_HOME = 'access/roles.ts'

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

/**
 * Аргументы вызова `payload.find({ … })` — по балансу скобок, чтобы условие
 * читалось целиком (вложенные `{}` в `where` не обрывают разбор).
 */
const findCalls = (code: string): string[] => {
  const out: string[] = []
  const re = /\.find\(\s*\{/g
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
    out.push(code.slice(open, end + 1))
    re.lastIndex = end + 1
  }
  return out
}

/** Служебный запрос «группы по филиалу» — копия правила. */
const isBranchGroupsCopy = (args: string): boolean =>
  /collection:\s*'groups'/.test(args) &&
  /branch:\s*\{\s*(equals|in)\s*:/.test(args) &&
  /overrideAccess:\s*true/.test(args)

describe('правило «группы филиала(ов)» — в одном месте (ADR-0011)', () => {
  it('вне канона (access/roles.ts) нет своей копии запроса «группы филиала»', () => {
    const offenders: string[] = []
    for (const { rel, code } of sources()) {
      if (rel === CANON_HOME) continue
      for (const args of findCalls(code)) {
        if (isBranchGroupsCopy(args)) offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])
  })

  it('канон читают те, кто считал группы филиала своей копией', () => {
    // Не «правило объявлено», а «потребители на каноне»: если кто-то вернёт свою
    // копию, этот тест падает вместе с предыдущим — но он ещё и показывает, что
    // канон вообще читается (иначе гейт был бы пустым).
    const chatRecipients = readFileSync(join(SRC, 'lib', 'chatRecipients.ts'), 'utf8')
    expect(chatRecipients).toMatch(/branchGroupIds\b/)

    const ownerBranch = readFileSync(join(SRC, 'lib', 'ownerBranch.ts'), 'utf8')
    expect(ownerBranch).toMatch(/branchGroupIds\b/)

    const fanOutAnnouncement = readFileSync(join(SRC, 'hooks', 'fanOutAnnouncement.ts'), 'utf8')
    expect(fanOutAnnouncement).toMatch(/branchGroupIdsFor\b/)

    const seedDemo = readFileSync(join(SRC, 'lib', 'demo', 'seedDemo.ts'), 'utf8')
    expect(seedDemo).toMatch(/branchGroupIds\b/)
  })
})

// ─── Гейт «лестница скоупов персонала — одна» ─────────────────────────────────
//
// Правило «кто персонал филиала» (лестница staffScope, access/roles.ts) читают
// ТРИ места: гейт создания темы (hooks/guardTopicGroup.ts), read-скоуп чата
// (access/chatScope.ts) и адресаты пуша (lib/chatRecipients.ts).
//
// Первое и второе читают канон. Третье считало «персонал филиала» СВОИМ запросом
// «users.branch = филиал И роль admin/coach» — а по лестнице филиал ТРЕНЕРА это
// филиалы ЕГО ГРУПП (users.branch канон для тренера не читает вовсе). Расхождение
// давало адресата, который не может открыть тему: тренер с users.branch = X, у
// которого нет групп в X, получал пуш о филиальной теме X.
//
// Приёмка мутационная: вернуть в lib/chatRecipients.ts роль 'coach' в запрос
// пользователей по филиалу — этот тест обязан покраснеть.

const CHAT_RECIPIENTS = 'lib/chatRecipients.ts'

describe('лестница скоупов персонала — одна (ADR-0011)', () => {
  it('в адресатах чата персонал филиала не выбирается по users.branch для тренера', () => {
    const code = readFileSync(join(SRC, ...CHAT_RECIPIENTS.split('/')), 'utf8')
    const staffQueries = findCalls(code).filter(
      (args) => /collection:\s*'users'/.test(args) && /branch:\s*\{/.test(args),
    )
    // Запрос «персонал филиала» есть — иначе проверка ниже была бы пустой.
    expect(staffQueries.length).toBeGreaterThan(0)
    // Роль тренера по users.branch — расхождение с лестницей: возвращать нельзя.
    // Проверяем ВСЕ такие запросы: новый запрос «персонал филиала» тоже не должен
    // приносить тренера по users.branch.
    for (const args of staffQueries) {
      expect(args).not.toMatch(/'coach'/)
    }
  })

  it('тренер филиала — адресат по своим группам, а не по users.branch', () => {
    // Второй потребитель лестницы в том же файле: тренеры групп. Он читает
    // канон «тренеры группы» (lib/coaches.ts), а не список тренеров по филиалу.
    // Проверка на ВЫЗОВ с аргументом, а не на импорт: импорт без вызова — мёртвый код.
    const code = readFileSync(join(SRC, ...CHAT_RECIPIENTS.split('/')), 'utf8')
    expect(code).toMatch(/groupCoachIds\(\s*[a-z]/)
  })
})
