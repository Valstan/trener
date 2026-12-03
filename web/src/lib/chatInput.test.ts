import { describe, expect, it } from 'vitest'

import { parseMessageCreate, parseTopicCreate } from './chatInput'

describe('parseTopicCreate', () => {
  it('парсит валидный вход и триммит тему', () => {
    expect(parseTopicCreate({ groupId: 3, title: '  Едем на соревнования  ' })).toEqual({
      scope: 'group',
      groupId: 3,
      branchId: null,
      title: 'Едем на соревнования',
      room: 'adults',
    })
  })

  it('разбирает филиальный и общешкольный чат, но не допускает там детскую комнату', () => {
    expect(parseTopicCreate({ scope: 'branch', branchId: 4, title: 'Филиал' })).toMatchObject({ scope: 'branch', branchId: 4, groupId: null })
    expect(parseTopicCreate({ scope: 'school', title: 'Школа' })).toMatchObject({ scope: 'school', branchId: null, groupId: null })
    expect(parseTopicCreate({ scope: 'school', title: 'Школа', room: 'children' })).toBeNull()
  })

  it('принимает детскую комнату только явным значением', () => {
    expect(parseTopicCreate({ groupId: 3, title: 'Команда', room: 'children' })?.room).toBe('children')
    expect(parseTopicCreate({ groupId: 3, title: 'Команда', room: 'other' })?.room).toBe('adults')
  })

  it('тема длиннее границы — отказ, а не тихое усечение', () => {
    // ПРОМТ КАРМАНА #1058: раньше тема молча обрезалась по 120 символов — автор
    // видел «отправлено», а в списке тем лежало обрезанное название.
    expect(parseTopicCreate({ groupId: 1, title: 'т'.repeat(200) })).toBeNull()
    expect(parseTopicCreate({ groupId: 1, title: 'т'.repeat(120) })?.title).toHaveLength(120)
  })

  it('мусор и пустое — null', () => {
    expect(parseTopicCreate(null)).toBeNull()
    expect(parseTopicCreate('x')).toBeNull()
    expect(parseTopicCreate({ groupId: 1 })).toBeNull()
    expect(parseTopicCreate({ groupId: 1, title: '   ' })).toBeNull()
    expect(parseTopicCreate({ groupId: '1', title: 'тема' })).toBeNull()
    expect(parseTopicCreate({ groupId: 0, title: 'тема' })).toBeNull()
    expect(parseTopicCreate({ groupId: 1.5, title: 'тема' })).toBeNull()
  })
})

describe('parseMessageCreate', () => {
  it('парсит сообщение; длиннее границы — отказ, а не тихое усечение', () => {
    // ПРОМТ КАРМАНА #1058: раньше сообщение обрезалось по 2000 символов молча —
    // автор видел «отправлено», а в чате лежал обрезанный текст.
    expect(parseMessageCreate({ topicId: 2, body: ' привет ' })).toEqual({ topicId: 2, body: 'привет' })
    expect(parseMessageCreate({ topicId: 2, body: 'я'.repeat(5000) })).toBeNull()
    expect(parseMessageCreate({ topicId: 2, body: 'я'.repeat(2000) })?.body).toHaveLength(2000)
  })

  it('сообщение из одних переносов строки — null, а не пустая реплика', () => {
    expect(parseMessageCreate({ topicId: 2, body: '\n\n\n' })).toBeNull()
    expect(parseMessageCreate({ topicId: 2, body: '  \n \n ' })).toBeNull()
  })

  it('схлопывает лишние пустые строки внутри', () => {
    expect(parseMessageCreate({ topicId: 2, body: 'а\n\n\n\n\nб' })!.body).toBe('а\n\nб')
  })

  it('мусор — null', () => {
    expect(parseMessageCreate({ topicId: -1, body: 'текст' })).toBeNull()
    expect(parseMessageCreate({ body: 'текст' })).toBeNull()
    expect(parseMessageCreate({ topicId: 1, body: 42 })).toBeNull()
  })
})
