# Линза проекта «trener»

> **Что это.** Живая карта проекта: что за проект, из каких модулей он состоит, как они
> связаны, где живёт опыт и как принимается новое задание. Задача линзы — чтобы **новая
> сессия или новый человек понял, что за проект и как в нём работают, не перечитывая
> весь код**.
>
> **Что это не.** Не второй источник правды. Карта **ссылается** на специализированные
> документы (`docs/m2-core-design.md`, `docs/role-interface-matrix.md`,
> `docs/acceptance-e2e.md`) и не дублирует их. Копия карты — это карта, которая
> разошлась с кодом.
>
> **Правило жизни линзы: «изменился проект — изменилась карта».** Оно записано в
> правилах проекта ([`../AGENTS.md`](../AGENTS.md) §«Система мозга проекта») и
> раскрыто в §8 ниже.

**Актуализировано:** 2026-12-01 · **Проверял:** координатор (правка по промту КАРМАНА
#424: §4.2 лестница `staffScope`, §4.4 `paymentBranch.ts`, §5 связи; §9 — маршрут
чтения, без изменений).

---

## 1. Что это за проект

**trener** — координатор детской футбольной школы. Тренер ведёт расписание групп и
шлёт объявления; родитель получает уведомление об изменении и **подтверждает** его;
тренер видит «приняли N из M».

- Статус: 🟢 в проде — `интер.вмалмыже.рф` (закрытое тестирование на вымышленных
  данных; юридический go-live каждой школы — отдельным решением владельца).
- План, стек, вехи и 152-ФЗ-floor: [`../../brain_matrica/docs/plans/trener-kickoff.md`](../../brain_matrica/docs/plans/trener-kickoff.md).
- Реестровая карточка: [`../../brain_matrica/projects/trener.md`](../../brain_matrica/projects/trener.md).
- Короткое описание продукта: [`../README.md`](../README.md).

**Стек (зафиксирован, не пересматривается без решения владельца):** PWA на React/Next
(app router) + **Payload CMS 3** + **PostgreSQL**; push — web-push по платформам
(iOS APNs / Android FCM HTTP v1 + VAPID), best-effort; сборка `pnpm` (пин в
`web/package.json`), гейты — `lint`/`typecheck`/`test`/`deadcode`/`build` + `recon-lint`.

## 2. Кто пользователи и что у них есть

| Роль | Что делает в продукте | Где живёт поверхность |
|---|---|---|
| Родитель | расписание, подтверждение, объявления, чат, оплата своих детей | `/parent/*`, `/onboarding/consent` |
| Тренер | ведёт расписание и группы, шлёт объявления, видит coverage, отвечает на вопросы | `/coach/*` |
| Администрация школы (админ филиала) | пользователи, группы, импорт, юр. документы филиала | `/coach/players`, `/coach/staff`, `/coach/import`, `/coach/legal` |
| Владелец сети | всё, плюс управление филиалами, оплатами, демо-режим | всё + Payload admin |
| Ребёнок | своя комната группы, матчи, RSVP | `/child`, `/match/*` |
| Заявитель (pending) | ждёт одобрения; ни в какую содержательную роль не входит | `/pending`, `/onboarding/role` |

Полная матрица «роль × возможность» и её разрывы — [`role-interface-matrix.md`](role-interface-matrix.md).

## 3. Ядро продукта (M2-поток) — то, ради чего проект существует

```
тренер меняет расписание (TrainingSessions)
   └─ хук fanOutScheduleChange → создаёт Notification (in-app очередь) + best-effort push
        └─ родитель открывает /parent → видит «непринятые» → подтверждает (/parent/ack)
             └─ Notification.status = acked → тренер видит coverage «приняли N из M»
                  └─ параллельно RSVP (пиду/не иду) по каждому ребёнку
```

Подробности модели данных, инвариантов (`changedAt`, `superseded`, H4/C2) и сценария
M2 — [`m2-core-design.md`](m2-core-design.md). Этот раздел линзы — **указатель**, а не
пересказ: при изменении потока правится `m2-core-design.md`, а линза обновляет
ссылку и одну строку «ядра».

Остальные вертикали (чат, матчи, объявления, вопросы тренеру, оплаты, согласия,
юридические документы) — те же три слоя: **данные → хук/правило → поверхность**.

## 4. Карта модулей

Слои лежат в `web/src/`. Правый столбец — где живёт приёмка модуля; это карта
«где что проверяется», а не список тестов.

### 4.1 Данные — `web/src/collections/`

| Модуль | Коллекции | Отвечает за |
|---|---|---|
| Идентичность | `Users`, `LoginTokens` | роли, филиал, вход по magic-link/паролю/SSO, токены входа |
| Структура школы | `Branches`, `Groups`, `Players` | филиалы, группы, дети (дети = `player`, отдельного логина ребёнка нет) |
| Расписание и явка | `TrainingSessions`, `Rsvps` | тренировки (с диффом изменений), ответы RSVP |
| Доставка | `Notifications`, `Devices` | in-app очередь, состояния доставки/прочтения/подтверждения, push-подписки |
| Право и согласие | `Consents`, `LegalDocuments`, `LegalSignatures` | согласие родителя (152-ФЗ), договор и подписи с хэшем версии |
| Коммуникация | `Announcements`, `Questions`, `QuestionMessages`, `ChatTopics`, `ChatMessages`, `ChatReads` | объявления, «вопрос тренеру», комнаты и темы, прочтения |
| Спорт | `Matches`, `MatchComments` | матчи, голы (`scorers[]`), комментарии |
| Деньги | `PaymentThreads` (+ `PaymentMessages`), `Subscriptions` | платёжный диалог «родитель + филиал», абонементы |
| Заявки | `ChildRegistrations` | заявка на ребёнка, одобрение, дедупликация |

### 4.2 Доступ — `web/src/access/`

`roles.ts` (роли и скоупы: `isFullOwner`, `adminBranchId`, `coachGroupIds`,
`parentGroupIds`, `childGroupIds`, **`staffScope` — единая лестница скоупов персонала:
владелец → все, админ филиала → группы своего филиала, тренер → свои группы**),
`scoped.ts`, `adminOnly.ts`, `adminOrSelf.ts`, `byGroup.ts`, `chatScope.ts`.

Правило (постулат 6): каждый пункт доступа дублируется на уровне collection/route
access — «спрятал кнопку» реализацией не считается. Тесты скоупов —
`access/*.test.ts` и `access/audit057.gates.test.ts`.

Правило **«лестница скоупов — одна»**: «кто какие группы и филиалы ведёт» живёт в
`roles.ts` (`staffScope`), и её читают все потребители (`byGroup.ts`, `chatScope.ts`,
`hooks/guardTopicGroup.ts`, `lib/groupScope.ts`, `lib/coverage.ts`). Копия правила в
одном из этих мест — источник молчаливых отказов (было: 404 групповой темы у
branch-admin, «Не удалось создать чат.» тренеру). Добавляя потребителя скоупа —
читать `staffScope`, а не переписывать лестницу.

Правило **«канон правил — один»**: разбор id связи (`lib/relId.ts`), адрес клиента
(`lib/requestMeta.ts`) и «кто тренеры этой группы» (`lib/coaches.ts`) определены ровно
по одному разу на проект. Копия правила — источник молчаливых расхождений: копии
разбора id приводили строковый id к числу по-разному (одна приводила, другая нет —
сравнение «число против строки» ломало привязку ребёнка), а копии адреса брали разный
элемент цепочки `x-forwarded-for` (последний — реальный адрес, первый — подделываемый
клиентом: подделка даёт новый бакет лимита на каждый запрос, то есть полный обход
ограничения частоты). Добавляя потребителя правила — читать канон, а не переписывать
правило; гейт `lib/canonRules.gates.test.ts` краснеет на возврате копии.

### 4.3 Хуки — `web/src/hooks/`

`fanOut*` (расписание, объявления, вопрос, ответ, матч, комментарий, платёж, чат,
регистрация) — доставка и размножение по участникам; `trackSessionChange` — волна
изменений и номер попытки; `guardTopicGroup`, `guardLegalDocument` — жёсткие гейты;
`cleanup*` — каскадные удаления связей; `ensureFirstUserAdmin`; `stampSubscription`;
`revalidateSchedule`; `demoGuestLimit` — лимит демо-сущностей.

### 4.4 Доменное ядро — `web/src/lib/`

| Подпапка/файл | Что в нём |
|---|---|
| `coverage.ts`, `rsvp.ts` | «приняли N из M», вердикт по пустой волне, ответы RSVP |
| `consentGate.ts`, `legal.ts`, `legalSeedTexts.ts` | гейт согласия 152-ФЗ (страница/роут/REST), юр. документы |
| `fee.ts`, `paymentTotals.ts`, `paymentInput.ts`, `subscriptionStatus.ts`, `paymentBranch.ts` | абонементы, деньги, статусы подписки, филиал платёжного диалога ребёнка |
| `matches.ts`, `matchesScorers.ts` | матчи и валидация гола (группа матча) |
| `playerDedup.ts`, `registrationFlow.ts` | дедупликация ребёнка при подтверждении заявки |
| `groupScope.ts`, `chatTopicScope.ts`, `chatRecipients.ts`, `chatRead.ts` | скоупы групп и тем чата |
| `coaches.ts` | канон «кто тренеры этой группы» (читают все фан-ауты и назначение тренеров) |
| `branchContext.ts`, `operator.ts`, `ownerBranch.ts` | филиальный контекст и оператор |
| `repeatSchedule.ts`, `sessionInput.ts` | повторяющееся расписание, валидация тренировки |
| `push/` (`send`, `message`, `consent`) | отправка, сборка сообщения, фильтр по согласию |
| `notifications/` (`ack`, `describe`) | подтверждение и человекочитаемое описание уведомления |
| `auth/` (`oidc`, `magicLink`, `session`, `tokens`, `invite`, `applicantUpgrade`, `home`, `radarLink`) | вход, приглашения, заявки, переходы по ролям |
| `demo/` (`demoLogin`, `seedDemo`, `constants`) | публичная витрина: вход под 5 ролями, изоляция, ночной reseed |
| `email/` (`magicLinkEmail`) | письмо со входом по magic-link (единственный исходящий шаблон) |
| `import/` (`parsePlayersCsv`, `importPlayers`) | импорт детей CSV с плоским белым списком групп |
| `metrika.ts`, `rateLimit.ts`, `securityHeaders.ts`, `pwa.ts`, `timingSafeEqualStr.ts`, `secretsBootstrap.ts`, `gracefulShutdown.ts`, `site.ts`, `relId.ts`, `requestMeta.ts`, `safeRevalidate.ts`, `apiErrorResponse.ts`, `structuredData.ts` | обвязка: метрика, лимиты, заголовки, PWA, крипто, секреты, завершение, SEO |

### 4.5 Поверхности — `web/src/app/`

- `(frontend)/` — продукт: `home`, `login`, `join`, `onboarding/{role,child,consent}`,
  `parent/*`, `coach/*`, `child`, `chat/*`, `account/*`, `match/*`, `payment-chat/*`,
  `pending`, `privacy`, `push/*`, `offline`, `demo`, `health`, `cron/*`.
- `(payload)/admin` — админка Payload CMS (справочники, импорт, конфигурация).
- `(frontend)/components/` — `AppShell` (каркас и табы по ролям), карточки, формы.

### 4.6 Инфраструктура и приёмка

| Слой | Где | За что |
|---|---|---|
| Гейты CI | `.github/workflows/ci.yml` | `recon-lint`, `brain-lint`, `memory-lint`, `actionlint`, lint, typecheck, тесты, knip, build, smoke-selftest |
| Миграции | `.github/workflows/apply-migration.yml` | накат по ref ветки — **до** мержа; `dry_run` по умолчанию |
| Деплой | `.github/workflows/deploy-prod.yml` | автодеплой из `main` + pipeline-smoke, откат при красном smoke |
| Аудит зависимостей | `.github/workflows/dependency-audit.yml` | `pnpm audit --prod --audit-level=high` (гейт: 0 high/critical) |
| Секреты | `.github/workflows/secret-scan.yml`, `docs/secrets-manager.md` | gitleaks + комната КАРМАНА |
| Проба паспорта | `.github/workflows/passport-probe.yml` | проверка SSO-провайдера (ЕСА/ВК ID) без продуктового кода |
| Живой smoke | `scripts/smoke.sh`, `scripts/smoke-selftest.sh` | продуктовые сценарии и самопроверка самого smoke |
| Развёртывание | `deploy/` | юнит, песочница, прикладной код деплоя |
| Стенд/сиды | `web/src/scripts/seed-dev.ts`, `seed-demo.ts`, `seed-legal-docs.ts` | локальная БД и демо-витрина |
| Профили машин | `docs/machines/README.md` + `<hostname>.md` | локальное окружение каждой машины |

## 5. Связи между модулями (кто что пишет и что читает)

| Узел | Пишет | Читает | Кто связывает |
|---|---|---|---|
| `TrainingSessions` | тренер/админ (через `/coach/schedule`) | coverage, RSVP, чат, матчи | `fanOutScheduleChange` → `trackSessionChange` |
| `Notifications` | `fanOut*` (сервер, `overrideAccess`) | очередь родителя, coverage, `ack` | `lib/notifications/ack.ts` (`decideAck`) |
| `Devices` | `push/subscribe` | `lib/push/send.ts` | согласие + `failureCount` → dead-letter |
| `Consents` | родитель на `/onboarding/consent` | гейт на всех родительских поверхностях | `lib/consentGate.ts` (страница/роут/REST) |
| `ChatTopics` | `/chat/topic` | список тем, страница темы | `lib/chatTopicScope.ts` + `access/chatScope.ts` + `guardTopicGroup` (все трое читают лестницу `roles.ts` → `staffScope`) |
| `PaymentThreads` | родитель/владелец | `/coach/payments`, `/parent/payments` | `fanOutPaymentMessage`, `lib/fee.ts`, `lib/paymentBranch.ts` (филиал диалога: страница и маршрут считают его по одному правилу) |
| `Player` | админ (импорт/руками), заявка на одобрение | расписание, чат, RSVP, оплаты | `lib/playerDedup.ts` + `registrationFlow.ts` |

Правило разбора связей: **идти от данных к поверхности**, а не наоборот — тогда
невидимые хуки (fan-out, cleanup, guard) не теряются.

## 6. Где проект реально работает (важно для антропогенеза)

| Поверхность | Устройство | Что отсюда следует |
|---|---|---|
| Родитель, тренер | **телефон** (основной сценарий — PWA) | крупные цели нажатия, читаемость с расстояния, один главный экран, работа без сети (`/offline`) |
| Владелец, админ | **компьютер** (Payload admin + `/coach/*` на десктопе) | плотные таблицы, работа с импортом, разбор платежей |
| Общее | 152-ФЗ минимизация | не показывать лишние данные ребёнка ни на одном устройстве |

## 7. Приём и разбор нового задания (кратко)

Полный порядок, роли и границы — в [`expert-council.md`](expert-council.md).
Исполняемая памятка — `.claude/commands/council.md` (`/council`).
Живые прогоны системы (кого звали, что решили, что показал стенд) —
[`council-dry-run.md`](council-dry-run.md).

```
новый промт → координатор (принимает, решает маршрут, пишет план)
   ├─ простая задача  → программист → критик → тестер
   └─ сложная задача  → разведчик → совет (роли по необходимости) → программист → критик → тестер
                                  ↓
                    вывод разбора → handoff / PENDING / docs / письмо Мозгу
```

Опыт проекта, который поднимается при разборе: см. §8 и
[`expert-council.md`](expert-council.md) → «Накопление опыта».

## 8. Правило «изменился проект — изменилась карта»

> **То же задание, которое меняет проект, обязано обновить линзу и реестр — в том же
> PR.** Правило записано в правилах проекта ([`../AGENTS.md`](../AGENTS.md)).

**Триггеры (что считается «проект изменился»):**

1. Новая коллекция, маршрут, роль, устройство или внешний интеграционный модуль.
2. Новая связь между существующими модулями или новое правило (гейт, инвариант,
   запрет).
3. Смена потока ядра (§3) или смена стека.
4. Переезд приёмки: новый гейт, новый стенд, новый сценарий.
5. Решение владельца, меняющее границы (постулат).

**Что обновлять:**

| Изменение | Куда |
|---|---|
| новый/переименованный модуль, новая связь | §4, §5 линзы |
| новое правило или запрет | постулаты ([`project-postulates.md`](project-postulates.md)) или `AGENTS.md` |
| новая роль/устройство | §2, §6 линзы + `docs/role-interface-matrix.md` |
| новая форма роли или маршрут разбора | [`expert-council.md`](expert-council.md) |
| новое место хранения опыта | §8.1 линзы + §«Накопление опыта» в реестре |

**Как проверять, что линза не разошлась с кодом (сверка):**

- список коллекций в §4.1 ↔ `web/src/collections/*.ts`;
- список маршрутов в §4.5 ↔ `web/src/app/(frontend)/`;
- список гейтов в §4.6 ↔ `.github/workflows/`;
- ядро §3 ↔ `docs/m2-core-design.md`;
- §7 ↔ `.claude/commands/council.md` и [`expert-council.md`](expert-council.md).

Сверку делает разведчик (или координатор, если совет не собирался) — результат пишется
в разбор. **Расхождение линзы с кодом — это баг приёмки, а не «мелочь на потом».**

### 8.1 Где живёт опыт проекта (память)

| Место | Что туда пишется | Когда поднимается |
|---|---|---|
| `docs/SESSION_HANDOFF.md` | итог сессии, что сделано, следующий шаг, решения без кода | каждый разбор — первым |
| `docs/PENDING_FOLLOWUPS.md` | отложенное с триггером и датой | ре-триаж старше 30 дней / `snoozed ≥ 3` |
| `docs/COMPLETED.md` | журнал закрытого: выполненные пункты, истории handoff, закрытые хвосты | при разборе «а это уже делали?» |
| `docs/GOTCHAS.md` | индекс грабель: симптом → причина → обходной путь | при новой грабле или повторном симптоме |
| `docs/<домен>.md` | проектные заметки, приёмочные разборы, профили машин | по теме задачи |
| `mailbox/to-brain/*.md` | переносимые находки, отчёты, вопросы Мозгу | при поиске переносимого паттерна (3-фильтр pool #009) |
| `.claude/commands/*.md` | скиллы-памятки (`/start`, `/close_session`, `/council`) | по команде |
| `../brain_matrica/cross-project-ideas/` | память экосистемы (чужая — **только чтение по индексу**) | через `brain_find.py` по симптому, не весь реестр |

**Второе хранилище не заводим.** Новый разбор пишется туда же, куда проект уже
пишет свои знания, — иначе совет будет помнить то, чего у проекта нет.

**Потолки файлов памяти (мандат Мозга 30.11, D-265).** `SESSION_HANDOFF.md` — не
журнал, а **стикер**: ≤ 16 КБ рабочий размер (жёсткий потолок 64 КБ). Всё, что
переживает две сессии, живёт в своём доме (`COMPLETED.md` — что сделано,
`GOTCHAS.md` — грабли, `PENDING_FOLLOWUPS.md` — отложенное), а в handoff —
**ссылка и вывод**. Потолки проверяет машинный гейт `scripts/memory-lint.sh`
(шаг CI рядом с `brain-lint`); без гейта правило остаётся пожеланием.

## 9. Маршрут чтения для новой сессии (или нового человека)

1. [`../README.md`](../README.md) — что это и стек.
2. **Этот файл** — модули, связи, приём.
3. [`project-postulates.md`](project-postulates.md) — почему так, а не иначе.
4. [`expert-council.md`](expert-council.md) — кто что делает в разборе.
5. [`SESSION_HANDOFF.md`](SESSION_HANDOFF.md) — что сейчас в работе.
6. `.claude/commands/council.md` — как провести новое задание через систему.

## 10. Что линза не покрывает (и где это искать)

| Вопрос | Где ответ |
|---|---|
| Как устроена M2-модель данных | [`m2-core-design.md`](m2-core-design.md), [`m3-design.md`](m3-design.md), [`m5-design.md`](m5-design.md) |
| Кто что видит | [`role-interface-matrix.md`](role-interface-matrix.md) |
| Как проходит приёмка живьём | [`acceptance-e2e.md`](acceptance-e2e.md), [`backlog-e2e-2026-08-24.md`](backlog-e2e-2026-08-24.md) |
| Как поднимать стенд | [`acceptance-e2e.md`](acceptance-e2e.md) §«Подготовка стенда», профиль машины в `docs/machines/` |
| Инциденты и как их чинили | [`incident-playbook.md`](incident-playbook.md), `docs/SESSION_HANDOFF.md` |
| Продакшн-рельсы | `deploy/`, `.github/workflows/`, `docs/cron.md`, `docs/backups.md` |
