import { describe, expect, it } from 'vitest'

import { threadMessages } from './threadMessages'

// КАНОН «переписка нитки» (ADR-0011): голова (вопрос родителя) + реплики, и
// подпись автора одна на оба экрана (родителя и тренера).
//
// Тест закрепляет ПОВЕДЕНИЕ: для обычного имени всё как было (имя КАК ЕСТЬ),
// а для имени «нет» — надпись места (канон имён, lib/authorName.ts). Именно это
// отличалось у двух копий: у экрана родителя подпись считалась по роли, у экрана
// тренера — по наличию имени, и пустое имя давало ПУСТУЮ подпись.

const base = {
  head: { body: 'Вопрос родителя', createdAt: '2026-12-01T10:00:00.000Z' },
  parentName: 'Анна Петрова',
  parentFallback: 'Вы',
  coachFallback: 'Тренер',
}

describe('threadMessages — переписка нитки', () => {
  it('голова нитки — вопрос родителя, подпись — имя родителя', () => {
    const messages = threadMessages({ ...base, replies: [] })
    expect(messages).toHaveLength(1)
    expect(messages[0]).toEqual({
      id: 'head',
      authorRole: 'parent',
      authorName: 'Анна Петрова',
      body: 'Вопрос родителя',
      createdAt: '2026-12-01T10:00:00.000Z',
    })
  })

  it('подпись родителя: имени нет — надпись места (не пустая подпись)', () => {
    expect(threadMessages({ ...base, parentName: undefined, replies: [] })[0].authorName).toBe('Вы')
    expect(threadMessages({ ...base, parentName: '', replies: [] })[0].authorName).toBe('Вы')
    expect(threadMessages({ ...base, parentName: '   ', replies: [] })[0].authorName).toBe('Вы')
    expect(
      threadMessages({ ...base, parentName: undefined, parentFallback: 'Родитель', replies: [] })[0]
        .authorName,
    ).toBe('Родитель')
  })

  it('реплика тренера подписана его именем — как есть', () => {
    const messages = threadMessages({
      ...base,
      replies: [
        {
          id: 7,
          author: { id: 3, name: 'Иван Иванов' },
          authorRole: 'coach',
          body: 'Ответ тренера',
          createdAt: '2026-12-01T11:00:00.000Z',
        },
      ],
    })
    expect(messages).toHaveLength(2)
    expect(messages[1]).toEqual({
      id: '7',
      authorRole: 'coach',
      authorName: 'Иван Иванов',
      body: 'Ответ тренера',
      createdAt: '2026-12-01T11:00:00.000Z',
    })
  })

  it('реплика тренера без имени — надпись места тренера', () => {
    const replies = [{ id: 7, author: { id: 3, name: '   ' }, authorRole: 'coach' as const, body: '' }]
    expect(threadMessages({ ...base, replies })[1].authorName).toBe('Тренер')
  })

  it('реплика тренера без автора (аккаунт удалён) — надпись места тренера', () => {
    const replies = [{ id: 7, author: null, authorRole: 'coach' as const, body: '' }]
    expect(threadMessages({ ...base, replies })[1].authorName).toBe('Тренер')
  })

  it('реплика родителя подписана его именем, а имени нет — подпись родителя', () => {
    const withName = threadMessages({
      ...base,
      replies: [{ id: 8, author: { id: 4, name: 'Анна Петрова' }, authorRole: 'parent', body: '' }],
    })
    expect(withName[1].authorName).toBe('Анна Петрова')

    const withoutName = threadMessages({
      ...base,
      replies: [{ id: 8, author: { id: 4, name: '' }, authorRole: 'parent', body: '' }],
    })
    expect(withoutName[1].authorName).toBe('Анна Петрова')
  })

  it('реплика родителя на экране тренера: имени нет — «Родитель»', () => {
    const messages = threadMessages({
      ...base,
      parentName: undefined,
      parentFallback: 'Родитель',
      replies: [{ id: 8, author: null, authorRole: 'parent', body: '' }],
    })
    expect(messages[1].authorName).toBe('Родитель')
  })

  it('id реплики — строкой, дата без даты — null', () => {
    const messages = threadMessages({
      ...base,
      replies: [{ id: 12, author: { id: 3, name: 'Тренер' }, authorRole: 'coach', body: 'x' }],
    })
    expect(messages[1].id).toBe('12')
    expect(messages[1].createdAt).toBeNull()
  })

  it('порядок: голова, затем реплики по порядку базы', () => {
    const messages = threadMessages({
      ...base,
      replies: [
        { id: 1, author: { id: 3, name: 'Тренер' }, authorRole: 'coach', body: 'первый' },
        { id: 2, author: { id: 3, name: 'Тренер' }, authorRole: 'coach', body: 'второй' },
      ],
    })
    expect(messages.map((m) => m.id)).toEqual(['head', '1', '2'])
    expect(messages.map((m) => m.body)).toEqual(['Вопрос родителя', 'первый', 'второй'])
  })

  it('связь-число (глубина 0) — имени нет, подпись места', () => {
    const replies = [{ id: 7, author: 3, authorRole: 'coach' as const, body: '' }]
    expect(threadMessages({ ...base, replies })[1].authorName).toBe('Тренер')
  })
})
