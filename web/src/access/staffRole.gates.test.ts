import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «роль персонала — в одном месте» (ADR-0011: одно правило — одно место).
//
// Класс дефекта: правило «кто персонал школы» было написано в проекте в ДВУХ формах —
//
//   • `isCoach(user) || isOwner(user)` — в семи coach-маршрутах (матч, счёт матча,
//     объявление, создание/правка тренировки, ответ и статус вопроса);
//
//   • `hasRole(user, 'owner', 'admin', 'coach')` — на всех coach-страницах, в access
//     коллекций (`createInOwnGroup`) и в двух маршрутах (`/coach/import/run`,
//     `/auth/invite`).
//
// Первая форма — гейт ДО-M5: до M5 роль `admin` была «владельцем де-факто», и
// миграцией batch 6 таких пользователей перевели в `owner`, а `admin`
// переопределили как ФИЛИАЛЬНОГО администратора (docs/m5-design.md §2). Гейт не
// переписали — и админ филиала перестал проходить первый рубеж, хотя страница его
// пускает и рисует форму («Форму, которую ему показали, отправить было нельзя» —
// тот же класс, что закрыт в промте КАРМАНА #210 для комментария к матчу).
//
// Гейт держит три вещи, иначе копия вернётся:
//   1. инлайновой связки `isCoach(...) || isOwner(...)` нет нигде в проде;
//   2. персональные маршруты читают канон `isStaffRole` (access/roles.ts);
//   3. набор ролей персонала ОДИН и тот же в каноне, на coach-страницах и в
//      access коллекций — иначе слои снова разойдутся.
//
// Граница «что персонал может трогать» здесь не проверяется: её держит лестница
// скоупов (`staffScope` → `staffCanManageGroup` / `adminOrCoachOwnGroup`), и её
// границы — отдельные каноны со своими гейтами.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const CANON = 'access/roles.ts'

/** Маршруты, в которых гейт «кто персонал» обязателен. */
const STAFF_ROUTES = [
  'app/(frontend)/coach/match/route.ts',
  'app/(frontend)/coach/match/result/route.ts',
  'app/(frontend)/coach/announcement/route.ts',
  'app/(frontend)/coach/session/route.ts',
  'app/(frontend)/coach/question/[id]/reply/route.ts',
  'app/(frontend)/coach/question/[id]/status/route.ts',
]

/**
 * Страницы и access-правила, которые пускают персонала: набор ролей у них должен
 * совпадать с каноном.
 *
 * Страницы с более узким набором намеренно НЕ в списке: `coach/legal` (owner|admin —
 * тренер не подписывает договор), `coach/requests` (только владелец), `coach/branch`
 * (только владелец), `coach/payment-chats` (владелец или админ филиала). Их набор —
 * осознанное решение экрана, а не копия правила «кто персонал».
 */
const STAFF_SURFACES = [
  'app/(frontend)/coach/schedule/page.tsx',
  'app/(frontend)/coach/matches/page.tsx',
  'app/(frontend)/coach/announcements/page.tsx',
  'app/(frontend)/coach/questions/page.tsx',
  'app/(frontend)/coach/session/[id]/page.tsx',
  'app/(frontend)/coach/question/[id]/page.tsx',
  'app/(frontend)/coach/players/page.tsx',
  'app/(frontend)/coach/import/page.tsx',
  'access/byGroup.ts',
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

const read = (rel: string): string => readFileSync(join(SRC, ...rel.split('/')), 'utf8')

/**
 * Комментарии вырезаются: описание дефекта в комментарии — не сам дефект.
 * Ложное срабатывание хуже отсутствия гейта.
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Роли из вызова `hasRole(user, 'a', 'b')`.
 *
 * Разбирается ТОЛЬКО гейт-guard вида `!hasRole(user, …)` — в каноне и на
 * страницах он именно такой. Первый по файлу вызов `hasRole` не годится: в
 * access/roles.ts это `isOwner` (`hasRole(user, 'owner')`), а не правило «персонал».
 */
const guardRoles = (code: string): string[] | null => {
  const match = stripComments(code).match(/!hasRole\(\s*user\s*,\s*([^)]*)\)/)
  if (!match) return null
  return match[1]
    .split(',')
    .map((role) => role.trim().replace(/^['"`]|['"`]$/g, ''))
    .filter(Boolean)
}

/** Роли канона — из определения `isStaffRole`. */
const canonRoles = (): string[] | null => {
  const match = stripComments(read(CANON)).match(
    /isStaffRole\s*=\s*\(\s*user\s*:\s*[\w\s|]+\)\s*:\s*boolean\s*=>\s*hasRole\(\s*user\s*,\s*([^)]*)\)/,
  )
  if (!match) return null
  return match[1]
    .split(',')
    .map((role) => role.trim().replace(/^['"`]|['"`]$/g, ''))
    .filter(Boolean)
}

describe('канон «кто персонал школы» — в одном месте (ADR-0011)', () => {
  it('инлайновой связки «тренер ИЛИ владелец» нет нигде в проде', () => {
    const offenders = walk(SRC)
      .filter((file) => !file.endsWith('.test.ts') && !file.endsWith('.test.tsx'))
      .map((file) => ({
        rel: relative(SRC, file).split(sep).join('/'),
        code: stripComments(readFileSync(file, 'utf8')),
      }))
      .filter(({ code }) =>
        /isCoach\([^()]*\)\s*\|\|\s*isOwner\(/.test(code) ||
        /isOwner\([^()]*\)\s*\|\|\s*isCoach\(/.test(code),
      )
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })

  it('канон на месте: isStaffRole в access/roles.ts', () => {
    expect(read(CANON)).toMatch(/export const isStaffRole\s*=/)
  })

  it('персональные маршруты читают канон, а не свою копию', () => {
    for (const rel of STAFF_ROUTES) {
      const code = read(rel)
      expect(code, rel).toMatch(/isStaffRole\(user\)/)
      expect(code, rel).toMatch(/import \{[^}]*isStaffRole[^}]*\} from '@\/access\/roles'/)
    }
  })

  it('набор ролей персонала один: канон, coach-страницы и access коллекций', () => {
    const roles = canonRoles()
    expect(roles).toEqual(['owner', 'admin', 'coach'])
    for (const rel of STAFF_SURFACES) {
      expect(guardRoles(read(rel)), rel).toEqual(roles)
    }
  })
})
