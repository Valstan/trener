import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт «серверные данные не копируются в состояние компонента» (ADR-0011: правило —
// в одном месте).
//
// Класс дефекта: `useState(<данные с сервера>)`. Копия замерзает на первом рендере,
// а сервер присылает новые данные (router.refresh() после действия клиента или после
// смены контекста филиала) — и экран продолжает показывать старые.
//
// Что это стоило (промт КАРМАНА #1281):
//   • компоновщики (тренировка/объявление/оплата/вопрос/импорт/приглашение) держали
//     ВЫБОР ПО УМОЛЧАНИЮ в состоянии. После смены контекста филиала список на экране
//     менялся, а выбранный id оставался от прежнего филиала: форма показывала группу
//     нового филиала, а отправляла группу чужого (для владельца сети серверный гейт
//     это не останавливает);
//   • списки (вопросы тренера, очередь родителя, ответы RSVP, дети) не перечитывали
//     серверный снимок, а серверные отметки «прочитано»/«просмотрено» ставились по
//     данным, которых на экране не было;
//   • форма правки тренировки брала поля документа на моменте монтирования: после
//     сохранения и router.refresh() показывала прежние дату и место.
//
// Приёмка мутационная: вернуть `useState(initial)` / `useState(groups[0].id)` /
// `useState(() => players[0]…)` в клиентском компоненте — этот тест обязан покраснеть.
//
// ОГРАНИЧЕНИЕ сканера (осознанное, не «дыра»): инициализатор разбирается по
// КОСТОЛЮЧНЫМ скобкам — тип-аргумент useState<T>(…) в скобки не входит, поэтому
// `useState<InboxItem[]>(initial)` читается как инициализатор `initial`, а тип —
// нет. Свой разбор TypeScript здесь не нужен: правило ловит форму, а не тип.
const SRC = fileURLToPath(new URL('..', import.meta.url)) // web/src
const SELF = 'clientSnapshot.gates.test.ts'

const walk = (dir: string): string[] => {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full)
  }
  return out
}

/** Клиентские компоненты приложения — только они держат состояние. */
const clientFiles = (): { rel: string; code: string }[] =>
  walk(join(SRC, 'app'))
    .filter((file) => !file.endsWith(SELF))
    .map((file) => ({
      rel: relative(SRC, file).split(sep).join('/'),
      code: readFileSync(file, 'utf8'),
    }))
    .filter(({ code }) => code.includes("'use client'"))

/** Индекс закрывающей скобки по счётчику глубины (строковые литералы не разбираем). */
const matchBracket = (code: string, open: number, openChar: string, closeChar: string): number => {
  let depth = 0
  for (let i = open; i < code.length; i++) {
    if (code[i] === openChar) depth++
    else if (code[i] === closeChar) {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

/**
 * Имена, пришедшие с сервера: пропсы компонента (и их локальные псевдонимы).
 *
 * Форма: `= ({ items: initial }: { items: InboxItem[] }) =>` → и «items», и
 * «initial» — данные с сервера (initial — псевдоним items).
 */
const serverNames = (code: string): string[] => {
  const names = new Set<string>()
  const pattern = /=\s*\(\s*\{/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(code)) !== null) {
    const open = match.index + match[0].length - 1
    const close = matchBracket(code, open, '{', '}')
    if (close === -1) continue
    for (const raw of code.slice(open + 1, close).split(',')) {
      const part = raw.trim().replace(/\s*=[\s\S]*$/, '') // убрать значение по умолчанию
      if (!part) continue
      for (const piece of part.split(':')) {
        const ident = piece.trim().replace(/^\.\.\./, '')
        if (/^[A-Za-z_$][\w$]*$/.test(ident)) names.add(ident)
      }
    }
  }
  // Форма «(props: { … })» — данные с сервера достаются через props.
  if (/\(\s*props\s*:/.test(code)) names.add('props')
  return [...names]
}

const escapeRe = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Комментарии вырезаются ДО проверки: иначе гейт цепляет исторические упоминания
 * («useState(initial)» в описании старого дефекта — это описание, а не сам дефект).
 * Ложное срабатывание хуже отсутствия гейта (правило репозитория).
 */
const stripComments = (code: string): string =>
  code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Открывающая скобка ВЫЗОВА useState — либо сразу, либо через тип-аргумент.
 *
 * Отдельная проверка нужна, потому что `useState` встречается ещё и в строке
 * импорта (`import React, { useState } from 'react'`): там после слова идёт `}`,
 * а не скобка вызова — такой матч пропускаем.
 *
 * @returns индекс открывающей скобки вызова или -1
 */
const stateCallOpen = (code: string, after: number): number => {
  let i = after
  while (i < code.length && /\s/.test(code[i])) i++
  if (code[i] === '<') {
    let depth = 0
    for (; i < code.length; i++) {
      if (code[i] === '<') depth++
      else if (code[i] === '>') {
        depth--
        if (depth === 0) {
          i++
          break
        }
      }
    }
    while (i < code.length && /\s/.test(code[i])) i++
  }
  return code[i] === '(' ? i : -1
}

/** Инициализаторы useState, которые берут данные с сервера. */
const serverBackedStates = (source: string): string[] => {
  const code = stripComments(source)
  const names = serverNames(code)
  if (!names.length) return []
  const offenders: string[] = []
  const pattern = /\buseState\b/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(code)) !== null) {
    const open = stateCallOpen(code, match.index + match[0].length)
    if (open === -1) continue
    const close = matchBracket(code, open, '(', ')')
    if (close === -1) continue
    const initializer = code.slice(open + 1, close)
    for (const name of names) {
      const re = new RegExp(`(^|[^\\w$.])${escapeRe(name)}\\b`)
      if (re.test(initializer)) {
        offenders.push(`${match.index}: useState(${initializer.replace(/\s+/g, ' ').trim()})`)
        break
      }
    }
  }
  return offenders
}

describe('канон «сервер — источник истины на экране» (ADR-0011)', () => {
  it('канон на месте — lib/clientSnapshot.ts', () => {
    const code = readFileSync(join(SRC, 'lib', 'clientSnapshot.ts'), 'utf8')
    expect(code).toMatch(/export const serverChoice/)
    expect(code).toMatch(/export const applyByKey/)
    expect(code).toMatch(/export const patchOverride/)
    expect(code).toMatch(/export const dropOverride/)
  })

  it('в клиентских компонентах нет состояния, начатого с серверных данных', () => {
    const offenders = clientFiles()
      .flatMap(({ rel, code }) => serverBackedStates(code).map((hit) => `${rel} → ${hit}`))
      .sort()
    expect(offenders).toEqual([])
  })

  it('проверка действительно ловит форму (а не молчит)', () => {
    // Мутация: возвращаем копию правила в файле, который её читает.
    const sample = `
      'use client'
      export const X = ({ items }: { items: { id: number }[] }) => {
        const [rows, setRows] = useState(items)
        return null
      }
    `
    expect(serverBackedStates(sample)).toHaveLength(1)
    // А форма без данных с сервера — чистая.
    const clean = `
      'use client'
      export const Y = () => {
        const [busy, setBusy] = useState(false)
        const [text, setText] = useState('')
        return null
      }
    `
    expect(serverBackedStates(clean)).toHaveLength(0)
  })

  it('псевдоним пропа распознаётся как данные с сервера', () => {
    const sample = `
      'use client'
      export const Z = ({ items: initial }: { items: { id: number }[] }) => {
        const [rows, setRows] = useState(initial)
        return null
      }
    `
    expect(serverBackedStates(sample)).toHaveLength(1)
  })

  it('компоненты с прежними копиями читают канон', () => {
    // Потребители канона — места, где копия была и где её убрали.
    const consumers = [
      'app/(frontend)/coach/schedule/SessionComposer.tsx',
      'app/(frontend)/coach/announcements/AnnouncementComposer.tsx',
      'app/(frontend)/coach/payments/PaymentForm.tsx',
      'app/(frontend)/coach/payment-chats/[id]/QuickPayment.tsx',
      'app/(frontend)/coach/import/ImportForm.tsx',
      'app/(frontend)/coach/staff/StaffInviteForm.tsx',
      'app/(frontend)/parent/QuestionForm.tsx',
      'app/(frontend)/coach/questions/CoachQuestions.tsx',
      'app/(frontend)/parent/ParentInbox.tsx',
      'app/(frontend)/parent/schedule/RsvpButtons.tsx',
      'app/(frontend)/coach/players/PlayerGroupList.tsx',
      'app/(frontend)/coach/schedule/SessionEditor.tsx',
      'app/(frontend)/coach/session/[id]/CoverageView.tsx',
      'app/(frontend)/chat/TopicComposer.tsx',
      'app/(frontend)/coach/matches/MatchComposer.tsx',
      'app/(frontend)/coach/requests/AdultRequestRow.tsx',
    ]
    for (const file of consumers) {
      const code = readFileSync(join(SRC, file), 'utf8')
      expect(code, `${file}: не читает канон clientSnapshot`).toContain('@/lib/clientSnapshot')
    }
  })

  it('канон определён ровно в одном месте', () => {
    const offenders = clientFiles()
      .map(({ rel, code }) => ({ rel, code }))
      .filter(({ code }) => /export const serverChoice\b|export const applyByKey\b/.test(code))
      .map(({ rel }) => rel)
    expect(offenders).toEqual([])
  })
})
