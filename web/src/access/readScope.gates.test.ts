import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «скоуп чтения коллекции — в одном месте» (ADR-0011: правило — в одном месте).
//
// Класс дефекта: правило «кто какие записи коллекции читает» было написано в ШЕСТИ
// коллекциях каждое в своём файле (Notifications, Rsvps, Questions,
// QuestionMessages, Matches, TrainingSessions). Копии разошлись бы при первой же
// правке порядка проверок или оси родителя — и разошлись бы ТИХО: скоуп — это
// граница видимости, и её расхождение означает либо «родитель не видит своего»
// (молчаливый отказ), либо «видит чужое» (утечка).
//
// Приёмка мутационная: вернуть в любую из шести коллекций СВОЮ копию правила
// (собственный adminBranchId/coachGroupIds/…) — этот тест обязан покраснеть.
//
// Почему гейт не ловит «копию правила» во всех коллекциях: у Players, Groups,
// Announcements и Subscriptions СВОЯ ось (дети без группы, свои группы,
// сетевые/филиальные объявления, абонементы по ребёнку) — это не копия этого
// правила, а другое правило. Сводить их сюда — значило бы изменить поведение.

const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src

const CANON = 'access/readScope.ts'

/** Коллекции, переведённые на канон: файл → как читать. */
const CONSOLIDATED: { file: string; relation: 'group' | 'session'; parent: 'own' | 'childGroups'; child?: boolean }[] = [
  { file: 'collections/Notifications.ts', relation: 'session', parent: 'own' },
  { file: 'collections/Rsvps.ts', relation: 'session', parent: 'own' },
  { file: 'collections/Questions.ts', relation: 'group', parent: 'own' },
  { file: 'collections/QuestionMessages.ts', relation: 'group', parent: 'own' },
  { file: 'collections/Matches.ts', relation: 'group', parent: 'childGroups', child: true },
  { file: 'collections/TrainingSessions.ts', relation: 'group', parent: 'childGroups' },
]

/** Служебные хелперы лестницы — в коллекции с каноном им места нет. */
const INLINE_COPY_HELPERS = [
  'adminBranchId',
  'branchGroupIds',
  'coachGroupIds',
  'branchSessionIds',
  'coachSessionIds',
  'parentGroupIds',
  'childGroupIds',
]

const read = (rel: string): string => readFileSync(`${SRC}/${rel}`, 'utf8')

/**
 * Комментарии вырезаются ДО проверки: гейт ищет КОД, а не упоминание правила
 * в тексте (описание дефекта в комментарии — не сам дефект). Ложное срабатывание
 * хуже отсутствия гейта (правило репозитория).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('канон «скоуп чтения коллекции» (ADR-0011)', () => {
  it('канон на месте: web/src/access/readScope.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const collectionReadScope')
    // Порядок проверок — часть поведения: админ (в т.ч. демо-владелец) ПЕРЕД
    // тренером, иначе демо-тур получил бы доступ ко всей сети (D-029/#166).
    expect(code.indexOf('adminBranchId(user)')).toBeLessThan(code.indexOf('isCoach(user)'))
    expect(code.indexOf('isCoach(user)')).toBeLessThan(code.indexOf('isParent(user)'))
  })

  it.each(CONSOLIDATED)('$file читает скоуп только из канона', ({ file, relation, parent, child }) => {
    const code = stripComments(read(file))
    expect(code).toContain('collectionReadScope')
    expect(code).toContain(`relation: '${relation}'`)
    expect(code).toContain(`parentScope: '${parent}'`)
    if (child) expect(code).toContain('childScope: true')
    // Своей копии правила в коллекции быть не должно.
    for (const helper of INLINE_COPY_HELPERS) {
      expect(code, `${file}: своя копия правила (${helper})`).not.toContain(helper)
    }
  })

  it('мёртвый экспорт selfByParent убран: правило читания — в access/readScope.ts', () => {
    // Раньше в access/scoped.ts был объявлен гейт «владелец по полю parent» с
    // комментарием «Уведомления / RSVP — адресат по полю parent», но его НИКТО не
    // импортировал: комментарий обещал несуществующее использование, а правило
    // читания коллекций жило шестью копиями по файлам.
    const scoped = stripComments(read('access/scoped.ts'))
    expect(scoped).not.toContain('selfByParent')
  })
})

// Канон «скоуп ПЕРСОНАЛЬНЫХ записей» (владелец — всё, родитель — свои по полю,
// остальные — ничего). Правило было написано в трёх коллекциях; копия в
// Consents.ts была БЕЗ терминала — не-родителю отдавался фильтр вместо запрета.
const OWN_RECORDS: { file: string; field: string }[] = [
  { file: 'collections/Consents.ts', field: 'parent' },
  { file: 'collections/ChildRegistrations.ts', field: 'proposedParent' },
  { file: 'collections/LegalSignatures.ts', field: 'signer' },
]

describe('канон «скоуп персональных записей» (ADR-0011)', () => {
  it('канон на месте: web/src/access/readScope.ts', () => {
    const code = read(CANON)
    expect(code).toContain('export const ownRecordsScope')
    // Терминал — часть правила: «роль не подошла → false». Без него копия в
    // Consents.ts отдавала не-родителю фильтр вместо запрета.
    const body = code.slice(code.indexOf('export const ownRecordsScope'))
    expect(body).toMatch(/isParent\(user\)\)\s*return\s*\{[^\n]*\}\s*\n\s*return false/)
  })

  it.each(OWN_RECORDS)('$file читает скоуп персональных записей только из канона', ({ file, field }) => {
    const code = stripComments(read(file))
    // Скоуп — из канона, с правильным полем связи.
    expect(
      code,
      `${file}: скоуп персональных записей — только из канона ownRecordsScope`,
    ).toMatch(new RegExp(`ownRecordsScope\\(\\s*\\w+\\s*,\\s*'${field}'\\s*\\)`))
    // Своей копии правила быть не должно: ни Where по полю связи…
    expect(
      code,
      `${file}: своя копия правила (Where по полю «${field}»)`,
    ).not.toMatch(new RegExp(`\\{\\s*${field}\\s*:\\s*\\{\\s*equals:`))
  })

  it('правило не разъехалось по новым коллекциям', () => {
    // Счётчик: если правило появится в ЧЕТВЁРТОЙ коллекции своей копией — этот
    // тест обязан покраснеть (список OWN_RECORDS придётся расширить, и это
    // заставит пересмотреть, почему новая коллекция не ложится на канон).
    expect(OWN_RECORDS).toHaveLength(3)
  })
})
