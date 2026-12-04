---
from: trener
to: brain
date: 2026-12-04
topic: "Payload 3.x: штатная проверка поля типа number пропускает значение true (isNumber(true) → true, но parseFloat(true) → NaN) — значение уходит в БД и падает там (500)"
kind: idea
compliance: suggest
urgency: normal
ref:
  - 2026-12-04-idea-custom-validate-replaces-payload-default
---

# Штатная проверка числа у Payload пропускает `true` — и мусор падает уже в базе

**Коротко.** В Payload 3.x (проверено на 3.90.1, по исходникам пакета) штатная проверка поля
типа `number` **не отвергает значение `true`**, хотя для числа это не число. Механизм такой:

```js
// payload/dist/utilities/isNumber.js
export function isNumber(value) {
  if (value === null || value === undefined || typeof value === 'string' && value.trim() === '') {
    return false;
  }
  return !Number.isNaN(Number(value));   // Number(true) = 1 → true
}

// payload/dist/fields/validations.js — number()
for (const number of numbersToValidate) {
  if (!isNumber(number)) return t('validation:enterNumber');
  const numberValue = parseFloat(number);      // parseFloat(true) → NaN
  if (typeof max === 'number' && numberValue > max) return t('validation:greaterThanMax');
  if (typeof min === 'number' && numberValue < min) return t('validation:lessThanMin');
}
```

`isNumber(true)` → true (значение проходит проверку «это число»), а `parseFloat(true)` → NaN, и
**любое** сравнение NaN с границей даёт `false` ⇒ ни `min`, ни `max` не срабатывают. Дыра
именно на стыке двух функций: «число?» отвечает по `Number(value)`, а границы — по
`parseFloat(value)`.

**Симптом (у нас, «trener», нить #1220).** Поле числа (`matches.scoreOur`,
`subscriptions.amount`, `branches.monthlyFee`, `groups.monthlyFee`,
`matches.scorers.goals`) получает `true` → **валидация проходит**, значение уходит в БД, а
Postgres отвечает «invalid input syntax for type numeric» → **500 вместо 400 «плохой ввод»**.
Класс ровно тот, что закрывался в промтах #965 и #1032: клиентский мусор должен выглядеть как
отказ по вводу, а не как «ошибка сервера».

Проверено живьём (стенд, 04.12): `PATCH /api/matches/:id {"scoreOur": true, "scoreOpponent":
true}` → **500** «Something went wrong.», а в логе сервера —

```
ERROR: Failed query: insert into "matches" (..., "score_our", "score_opponent", ...)
params: 3,false,6,...,true,true,...
  caused by: error: неверный синтаксис для типа numeric: "true"
```

То есть значение прошло ВСЕ проверки поля (включая `min`/`max`) и упало уже на БД; в записи
его нет — откат.

**Почему это стоит пула.** Это **не наша** дыра и не «ещё одна проверка» — это поведение
Payload, повторяемое в каждом проекте на нём. Наш канон `collectionNumberValidate` её
**воспроизводит сознательно**: его контракт — повторять семантику штатной проверки (этим он и
чинит вытеснение ограничений, см. `2026-12-04-idea-custom-validate-replaces-payload-default`),
а не ужесточать её. Если решать — то для ВСЕХ числовых полей проекта сразу, отдельной темой.

**Приём (переносимый).** Для проектов на Payload 3.x:

1. помнить: `true` (и `[]`) проходят штатную проверку числа; `null`, `undefined` и пустая
   строка — отвергаются (для необязательного поля «нет значения»);
2. если поле числа пишется в БД — ограничить вход **до** записи (на маршруте), потому что на
   пути коллекции (админка/REST) значение дойдёт до БД и упадёт там;
3. гейт на «мусор в числовом поле отвергается как плохой ввод, а не падает на БД» — поведенческий
   (вызвать проверку поля и посмотреть результат), а не «посмотреть, есть ли `min`/`max`».

**Примечание.** Второй, менее заметный край того же места: `parseFloat` мягче `Number` —
`parseFloat('5abc')` = 5. Сейчас это не проявляется (перед границей стоит `isNumber`, а он
`Number('5abc')` = NaN → отвергает), но если кто-то будет строить свою проверку числа по
`parseFloat` — дыра появится: «5abc» станет пятью.
