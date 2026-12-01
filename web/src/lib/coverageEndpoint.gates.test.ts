import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

// Гейт против рецидива (промт КАРМАНА #523): экран coverage тренера опрашивает
// `/coach/coverage` каждые 15 секунд, а маршрута с таким адресом НЕ БЫЛО — запрос
// уходил в 404, catch в компоненте глотал ошибку молча, и живая цифра «приняли N
// из M» не оживала никогда (экран выглядел живым, но стоял на цифрах момента
// открытия страницы).
//
// Гейт держит две вещи: маршрут существует, и компонент опрашивает ИМЕННО его
// (переименование файла без правки компонента снова оставит экран мёртвым).
const VIEW = '../app/(frontend)/coach/session/[id]/CoverageView.tsx'
const ROUTE = '../app/(frontend)/coach/coverage/route.ts'

const viewCode = (): string => readFileSync(fileURLToPath(new URL(VIEW, import.meta.url)), 'utf8')
const routeExists = (): boolean => existsSync(fileURLToPath(new URL(ROUTE, import.meta.url)))

describe('coverage: живое обновление экрана тренера', () => {
  it('маршрут /coach/coverage существует', () => {
    expect(routeExists()).toBe(true)
  })

  it('компонент опрашивает /coach/coverage', () => {
    expect(viewCode()).toContain('/coach/coverage?sessionId=')
  })

  it('ошибка обновления не глотается молча (в консоли браузера видна)', () => {
    // Молчаливый catch и есть причина, почему отсутствие маршрута не заметили.
    const code = viewCode()
    expect(code).not.toMatch(/catch\s*\{\s*\/\/[^\n]*молча/)
    expect(code).toMatch(/console\.(warn|error)\(\s*'\[coverage\]/)
  })
})
