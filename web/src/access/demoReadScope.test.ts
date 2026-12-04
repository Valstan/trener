import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт против рецидива D-029/#166 на ЧТЕНИИ.
//
// #152 закрыл запись: server-mediated роуты перевели с isOwner на isFullOwner /
// staffCanManageGroup. Но страницы (server components) остались на isOwner и читали
// коллекции с overrideAccess без фильтра филиала — 24.08 демо-владелец (публичный
// вход с /demo, roles:['owner']) видел на них живую сеть: email ждущих заявителей,
// список персонала сети с email, имена всех филиалов и групп.
//
// Правило: на этих экранах «сетевой охват» решается ТОЛЬКО isFullOwner, а остальные
// (включая демо-владельца) скоупятся своим филиалом через adminBranchId.
// Тест намеренно смотрит на исходник: логика живёт внутри server component'а,
// который не поднять юнит-тестом без БД, а забыть её легче всего именно при правке
// соседней строки.
const NETWORK_SCOPE_PAGES = [
  'app/(frontend)/coach/requests/page.tsx',
  'app/(frontend)/coach/staff/page.tsx',
  'app/(frontend)/coach/import/page.tsx',
  'app/(frontend)/coach/announcements/page.tsx',
  'app/(frontend)/chat/page.tsx',
]

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src

const src = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8')

describe('демо→живое: экраны персонала скоупятся isFullOwner, а не isOwner', () => {
  it.each(NETWORK_SCOPE_PAGES)('%s решает охват через isFullOwner', (rel) => {
    expect(src(rel)).toMatch(/\bisFullOwner\s*\(/)
  })

  it.each(NETWORK_SCOPE_PAGES)('%s не расширяет выборку по isOwner', (rel) => {
    // Запрещена именно форма «isOwner(user) ? <широкая выборка> : <скоуп>»:
    // роль-гейт `if (!isOwner(user)) redirect('/home')` остаётся законным.
    const code = src(rel).replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toMatch(/isOwner\s*\(\s*user\s*\)\s*\?/)
    expect(code).not.toMatch(/=\s*isOwner\s*\(\s*user\s*\)\s*$/m)
  })
})

// ─── ГЕЙТ, КОТОРЫЙ ПРОПУСТИЛ ДЫРУ (промт КАРМАНА #1238) ──────────────────────
//
// Класс дефекта ТОТ ЖЕ (D-029/#166, демо→живое), но форма — другая, и верхний
// гейт её не видел.
//
// Гейт выше запрещал ТЕРНАРНУЮ форму: `isOwner(user) ? <широкая выборка> : <скоуп>`.
// А в коде стояла ОТРИЦАТЕЛЬНАЯ:
//
//     if (!isOwner(user)) {
//       // скоуп: админ филиала → группы филиала, тренер → свои группы
//       if (!groupIds.includes(groupId ?? -1)) notFound()
//     }
//
// Форма читается наоборот, но значит ровно то же: «владелец сети → скоуп НЕ
// применяется». Для ДЕМО-владельца (roles:['owner'], demo:true) `isOwner` = true,
// значит блок со скоупом пропускался целиком.
//
// Почему это дошло до прода: вопрос читался с `overrideAccess: true`, то есть
// гейт коллекции его не держал — скоуп держал ТОЛЬКО этот блок. Страница нитки
// вопроса (/coach/question/[id]) отдавала демо-владельцу текст вопроса живого
// родителя, имя и телефон родителя. А маршруты ответа и статуса на ТОЙ ЖЕ нитке
// уже были переведены на staffCanManageGroup и давали демо-владельцу 403 — то
// есть чтение было строго шире записи.
//
// Законная форма отрицательного гейта — РОЛЬ-гейт: `if (!isOwner(user))
// redirect('/home')` («экран не для тебя», данных не читаем). Именно она
// остаётся законной; форма с блоком (проверка владения данными) — нет.

/**
 * Отрицательная форма гейта, за которой НЕ редирект: `if (!isOwner(user)) {`.
 *
 * Пробел перед `redirect` — ВНУТРИ lookahead: иначе `\s*` откатывается назад и
 * проверка смотрит на позицию до пробела, где `redirect` ещё не начинается, —
 * и законный роль-гейт `if (!isOwner(user)) redirect('/home')` помечается как
 * дефект (ложное срабатывание хуже отсутствия гейта).
 */
const NEGATED_OWNER_GUARD = /if\s*\(\s*!\s*isOwner\s*\(\s*user\s*\)\s*\)(?!\s*redirect\s*\()/g

/**
 * Комментарии вырезаются ДО проверки: описание дефекта в комментарии — не сам
 * дефект. Ложное срабатывание хуже отсутствия гейта (правило репозитория).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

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

/** Прод-код проекта (без тестов). */
const prodFiles = (): { rel: string; code: string }[] =>
  walk(SRC)
    .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: stripComments(readFileSync(file, 'utf8')),
    }))

describe('демо→живое: отрицательная форма гейта «владелец видит всё»', () => {
  it('в проде нет гейта, который отменяет скоуп для владельца по isOwner', () => {
    // Возвращать сюда `if (!isOwner(user)) { …скоуп… }` — этот тест обязан покраснеть.
    const offenders: string[] = []
    for (const { rel, code } of prodFiles()) {
      NEGATED_OWNER_GUARD.lastIndex = 0
      if (NEGATED_OWNER_GUARD.test(code)) offenders.push(rel)
    }
    expect(offenders).toEqual([])
  })

  it('лестница владения ниткой вопроса — одна: все три места читают канон', () => {
    // Страница (чтение) и два маршрута (запись) решают владение ниткой. Разъехаться
    // им больше негде: все трое читают один канон staffCanManageGroup.
    const OWNERSHIP_PLACES = [
      'app/(frontend)/coach/question/[id]/page.tsx',
      'app/(frontend)/coach/question/[id]/reply/route.ts',
      'app/(frontend)/coach/question/[id]/status/route.ts',
    ]
    for (const rel of OWNERSHIP_PLACES) {
      const code = stripComments(src(rel))
      expect(code, rel).toContain('staffCanManageGroup')
      // Своей копии лестницы в месте быть не должно.
      expect(code, rel).not.toContain('isOwner(')
      expect(code, rel).not.toContain('branchGroupIds')
      expect(code, rel).not.toContain('coachGroupIds')
      expect(code, rel).not.toContain('adminBranchId')
    }
  })
})
