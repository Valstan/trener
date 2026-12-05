import { describe, expect, it } from 'vitest'

import { childLoginOnWrite } from './childLoginOnWrite'

// Хук нормализации логина ребёнка при ЛЮБОЙ записи (ADR-0011: правило — в одном месте).
//
// Главный дефект: приведение логина к строчным жило ТОЛЬКО в маршруте приложения
// (account/child-account), а запись владельцем (админка Payload, поле users.login
// доступно owner'у) писала логин как есть. Чтение при входе приводит введённое к
// строчным ВСЕГДА и ищет `login equals <строчные>` ⇒ логин, заданный владельцем с
// заглавной («Ivan»), не находился НИКОГДА: ребёнок заперт в своём аккаунте без
// внятной причины.
//
// Второй дефект: адрес аккаунта (синтетический, производится от логина) при правке
// логина не обновлялся — оставался по старому логину.

type Args = {
  data: Record<string, unknown> | null | undefined
  originalDoc?: Record<string, unknown> | null
}

const run = async ({ data, originalDoc }: Args): Promise<Record<string, unknown>> =>
  (await childLoginOnWrite({ data, originalDoc, req: {} } as never)) as unknown as Record<string, unknown>

describe('childLoginOnWrite — запись логина ребёнка', () => {
  it('логин приводится к строчным (любой путь записи)', async () => {
    expect((await run({ data: { login: 'Ivan' } })).login).toBe('ivan')
    expect((await run({ data: { login: '  Ivan.Petrov ' } })).login).toBe('ivan.petrov')
  })

  it('логин без изменений не трогается', async () => {
    expect((await run({ data: { login: 'ivan' } })).login).toBe('ivan')
  })

  it('логин не приходит (правка другого поля) — ничего не меняем', async () => {
    const out = await run({ data: { name: 'Иван' }, originalDoc: { login: 'Ivan' } })
    expect(out.login).toBeUndefined()
    expect(out.email).toBeUndefined()
  })

  it('пустой логин не затирает сохранённый', async () => {
    const out = await run({ data: { login: '   ' }, originalDoc: { login: 'ivan' } })
    expect(out.login).toBe('   ')
  })

  it('синтетический адрес обновляется под новый логин', async () => {
    const out = await run({
      data: { login: 'petya' },
      originalDoc: { login: 'ivan', email: 'ivan@children.trener.invalid' },
    })
    expect(out.email).toBe('petya@children.trener.invalid')
  })

  it('настоящий адрес, заданный владельцем, НЕ трогается', async () => {
    const out = await run({
      data: { login: 'petya' },
      originalDoc: { login: 'ivan', email: 'real@example.ru' },
    })
    expect(out.email).toBeUndefined()
  })

  it('присланный синтетический адрес приводится к канону', async () => {
    const out = await run({ data: { login: 'petya', email: 'ivan@children.trener.invalid' } })
    expect(out.email).toBe('petya@children.trener.invalid')
  })

  it('присланный настоящий адрес остаётся как есть', async () => {
    const out = await run({ data: { login: 'petya', email: 'real@example.ru' } })
    expect(out.email).toBe('real@example.ru')
  })

  it('создание аккаунта: синтетический адрес из логина', async () => {
    const out = await run({ data: { login: 'ivan', email: 'ivan@children.trener.invalid' } })
    expect(out.login).toBe('ivan')
    expect(out.email).toBe('ivan@children.trener.invalid')
  })
})
