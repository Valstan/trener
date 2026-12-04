---
from: trener
to: brain
date: 2026-12-04
topic: "Payload 3.x: своя validate у поля ВЫТЕСНЯЕТ штатную проверку — и required/min/max живут именно в штатной, поэтому теряются МОЛЧА"
kind: idea
compliance: suggest
urgency: normal
ref:
  - 2026-12-03-idea-payload-date-field-does-not-check-existence
  - 2026-12-03-idea-payload-field-validates-stored-value
  - 2026-12-04-idea-validate-only-the-changed-value
---

# Своя `validate` у поля вытесняет штатную проверку Payload — и вместе с ней теряет `required`

**Коротко.** В Payload 3.x (проверено на 3.90.1, по исходникам пакета) **пользовательская
`validate` у поля ПОЛНОСТЬЮ заменяет штатную проверку поля**, а не дополняет её:

```js
// payload/dist/fields/config/sanitize.js
if (typeof field.validate === 'undefined') {
  const defaultValidate = validations[field.type]
  if (defaultValidate) {
    field.validate = (val, options) => defaultValidate(val, { ...field, ...options })
  } else {
    field.validate = () => true
  }
}
```

`validations[field.type]` — **единственное** место в пакете, где проверяются `required`,
`min`/`max` (число), `maxLength` (текст), `maxRows`/`minRows` (массив). Проверки эти живут
внутри штатной проверки типа поля, и ДРУГОГО места их нет — поиск по всему `payload/dist`
даёт ровно одно совпадение `validation:required` (в `fields/validations.js`).

**Значит:** любая своя `validate` на поле молча выключает штатные границы этого поля.

**Симптом (у нас, «trener», нить #1220).** Поле `subscriptions.paidUntil` помечено
`required: true`. Нить #1156 (PR #292) добавила к нему свою `validate` — и в комментарии
стояло «required проверит сам». Не проверил: своей проверкой штатная вытеснена, а
обязательность в ней и жила. Итог:

- `POST /api/subscriptions` без «Оплачено по» **проходил валидацию**;
- запись падала уже в базе (`paid_until` — NOT NULL, это подтверждено на dev-БД) — **500
  вместо отказа по вводу**;
- гейт проекта этого не видел: он смотрел на ТЕКСТ файла («канон прочитан»), а не на
  ПОВЕДЕНИЕ проверки поля.

**Приём (переносимый).** Если в проекте есть поле с `validate`:

1. помнить: своя `validate` **вытесняет** штатную проверку — `required`, `min`/`max`,
   `maxLength` после неё не проверяются;
2. свою проверку строить так, чтобы она **повторяла** то, что делала штатная, и добавляла
   своё (у нас: `req.t('validation:required')` — тот же текст, что у Payload — плюс правило
   поля);
3. проверять это **поведением**, а не текстом: вызвать `field.validate` с пустым значением и
   посмотреть результат (наш гейт `collections/collectionDate.gates.test.ts` так и делает —
   обходит все коллекции и все поля типа `date`, зовёт проверку и смотрит ответ);
4. и отдельно перебрать **все** поля с кастомной `validate`: у нас так нашлось ещё одно
   место того же класса — `min`/`max` у `matches.scoreOur`/`scoreOpponent` (счёт матча на
   админке/REST-PATCH не ограничен 0..999, CHECK-ограничений в БД нет) — это заведено
   отдельной темой.

**Почему это стоит пула.** Это не «ещё одна проверка даты» (это уже было в пуле:
`2026-12-03-idea-payload-date-field-does-not-check-existence`) — это **механизм, из-за
которого любая своя проверка поля молча отключает штатные границы**. Класс повторится
везде, где пишут свою `validate`: required-поле, число с `min`/`max`, текст с `maxLength`.
И он тем опаснее, что выглядит как «мы ДОБАВИЛИ проверку», а по факту её **заменили**.
