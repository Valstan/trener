import { describe, expect, it } from 'vitest'

import { readJsonBody } from './requestBody'

// Юнит-тест канона «прочитать тело JSON-запроса» (web/src/lib/requestBody.ts).
//
// Проверяем ровно то, ради чего канон и выделялся: тело ВСЕГДА приходит
// объектом, поэтому маршруту не нужно (и не должен) разыменовывать его без
// проверки.

const req = (raw: string): Request =>
  new Request('http://localhost/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: raw,
  })

describe('канон чтения тела запроса (readJsonBody)', () => {
  it('объект — приходит как есть', async () => {
    const body = await readJsonBody(req(JSON.stringify({ a: 1, b: 'два' })))
    expect(body).toEqual({ a: 1, b: 'два' })
  })

  it('пустое тело — пустой объект, а не исключение', async () => {
    const body = await readJsonBody(req(''))
    expect(body).toEqual({})
  })

  it('битый JSON — пустой объект, а не исключение', async () => {
    const body = await readJsonBody(req('{не json'))
    expect(body).toEqual({})
  })

  it('тело null (валидный JSON!) — пустой объект, а не null', async () => {
    // Главный дефект: null — валидный JSON, req.json() его не бросает, и
    // маршрут, разыменовывающий тело, на этом падал TypeError'ом → 500.
    const body = await readJsonBody(req('null'))
    expect(body).toEqual({})
    expect(body).not.toBeNull()
  })

  it('тело — массив: пустой объект (нужен объект с полями, а не список)', async () => {
    const body = await readJsonBody(req('[1,2,3]'))
    expect(body).toEqual({})
  })

  it('тело — примитив (число/строка): пустой объект', async () => {
    expect(await readJsonBody(req('42'))).toEqual({})
    expect(await readJsonBody(req('"строка"'))).toEqual({})
  })

  it('вложенный объект не разворачивается — значения приходят как пришли', async () => {
    const body = await readJsonBody(req(JSON.stringify({ nested: { deep: 1 } })))
    expect(body.nested).toEqual({ deep: 1 })
  })
})
