import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт против рецидива бэклог-п.7: по planned-тренировке (у которой ещё не было
// изменений, то есть нет волны) тренер НЕ видел сводки явки, хотя родители по
// RSVP на такие тренировки отвечают, и ответы лежали в базе.
//
// Причина была одна — компонент возвращался из рендера ДО блока явки:
//   if (!cov.wave) return <«Подтверждать нечего»>
//
// Гейт держит проводку: решение «что показывать» считается чистой функцией
// coverageScreen, ветка без волны обязана содержать карточку явки, а список
// расписания — тянуть сводку по всем тренировкам.
const VIEW = '../app/(frontend)/coach/session/[id]/CoverageView.tsx'
const LIST = '../app/(frontend)/coach/schedule/page.tsx'

const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

/** Текст ветки «волны нет» — от маркера до конца раннего возврата. */
const noWaveBranch = (code: string): string => {
  const start = code.indexOf('if (!cov.wave)')
  if (start < 0) return ''
  const end = code.indexOf('const { summary', start)
  return code.slice(start, end === -1 ? start + 1200 : end)
}

describe('coverage: явка видна и без волны (бэклог п.7)', () => {
  it('решение «что показывать» считается чистой функцией', () => {
    expect(read(VIEW)).toMatch(/coverageScreen\s*\(\s*cov\.wave\s*\)/)
  })

  it('ветка «волны нет» показывает карточку явки', () => {
    const branch = noWaveBranch(read(VIEW))
    expect(branch).toContain('showRsvp')
    expect(branch).toContain('RsvpCard')
  })

  it('ветка «волны нет» не возвращает экран без явки', () => {
    // Раньше: return (<div>…Подтверждать нечего…</div>) — сводки явки в ветке не было.
    const branch = noWaveBranch(read(VIEW))
    expect(branch).not.toMatch(/return\s*\(\s*<div className="card stack-sm">\s*<strong[^>]*>Подтверждать нечего/)
  })

  it('сводка явки в списке расписания тянется по ВСЕМ тренировкам', () => {
    const list = read(LIST)
    expect(list).toContain('loadRsvpSummaries(payload, sessions.docs)')
    expect(list).toMatch(/rsvpBySession\.get\(s\.id\)/)
  })
})
