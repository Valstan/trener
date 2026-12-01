// Достаёт числовой id из relationship-значения Payload: при depth:0 это число,
// при заполненной связи — объект с .id. Возвращает null, если связь пуста/неожиданна.
// (Postgres-адаптер использует числовые id.)
//
// КАНОН разбора relationship-id во всём проекте (ADR-0011: одна реализация правила,
// читают все). Раньше этот же разбор был продублирован девять раз — в `access/roles.ts`
// (×4), `collections/Players.ts`, `lib/import/importPlayers.ts`, `hooks/guardTopicGroup.ts`
// и ещё в двух КОПИЯХ (`lib/auth/magicLink.ts`, `lib/auth/invite.ts`) — с ДРУГИМ
// контрактом: копии возвращали `number | string` (строку не приводили к числу),
// а канон — `number | null`. Расхождение давало сравнения «число против строки»
// (`currentParent !== userId` в linkPlayerToUser): пока id'ы приходят числами (Postgres),
// оно латентно, но любой id, пришедший строкой (другое хранилище, ручной вызов API),
// даёт ложный отказ «ребёнок привязан к другому аккаунту» (409) вместо идемпотентной
// привязки. Копии удалены — здесь единственное правило.
//
// Числовой id приводится к number: строковый '5' → 5, нечисловая строка → null.
// Сравнение id'ов в проекте — числовое, поэтому разные представления одного id
// не должны выглядеть как разные значения.
export const relId = (v: unknown): number | null => {
  if (v == null) return null
  if (typeof v === 'number') return v
  if (typeof v === 'string') {
    // Пустая строка — не id: Number('') даёт 0, а 0 — не существующий id.
    // Без этой проверки пустая связь выглядела бы как «группа №0».
    const trimmed = v.trim()
    if (!trimmed) return null
    const n = Number(trimmed)
    return Number.isFinite(n) ? n : null
  }
  if (typeof v === 'object' && 'id' in v) {
    return relId((v as { id: unknown }).id)
  }
  return null
}
