// КАНОН «показать дату в интерфейсе» (ADR-0011: одно правило — одно место).
//
// Правил было четыре, и у каждого были копии в других файлах:
//
//   • formatRuDate — дата без времени («1 июля 2026 г.»): копии были в
//     app/(frontend)/coach/payments/page.tsx, app/(frontend)/parent/payments/page.tsx и
//     app/(frontend)/coach/payments/player/[id]/page.tsx;
//   • formatRuDateTime — дата со временем («1 июля, 18:00»): копии были в
//     app/(frontend)/chat/page.tsx, app/(frontend)/chat/[id]/page.tsx,
//     app/(frontend)/coach/questions/CoachQuestions.tsx и
//     app/(frontend)/parent/AnnouncementsFeed.tsx.
//
// Копии были побайтно одинаковыми (различались только подстановки «пока пусто» и «—»
// в местах вызова), но жили по несколько в разных файлах: правка формата («показывать
// год покороче») разошлась бы на половины, и заметил бы это тот, кто полез смотреть
// на все экраны разом.
//
// ⚠️ Это НЕ то же правило, что «время школы». `formatDateTime`
// (web/src/lib/notifications/describe.ts) всегда показывает Europe/Moscow — это время
// школы, и оно вшито в тексты уведомлений родителю. Здесь время показывается в
// часовом поясе УСТРОЙСТВА (на сервере — пояса сервера), и объединение копий этого
// НЕ меняло: видно ровно то, что было видно раньше. Свести два правила — изменение
// внешнего поведения (устройство в другой зоне увидит другое время), а решение об
// этом — за владельцем (docs/PENDING_FOLLOWUPS.md).
//
// ПРОМТ КАРМАНА #1420 (безопасное обслуживание). Три вида даты, которых в каноне не
// было, жили ВОСЕМЬЮ копиями по экранам — и копии расходились:
//
//   • короткая дата (`toLocaleDateString('ru-RU')` без опций → «01.07.2026») —
//     6 мест: app/(frontend)/account/ChildApprovalRequests.tsx,
//     app/(frontend)/coach/requests/ChildRequestCard.tsx,
//     app/(frontend)/coach/legal/page.tsx,
//     app/(frontend)/coach/payments/PaymentForm.tsx,
//     app/(frontend)/coach/payment-chats/[id]/page.tsx,
//     app/(frontend)/coach/payment-chats/[id]/QuickPayment.tsx;
//   • дата со временем полной формой (`toLocaleString('ru-RU')` без опций →
//     «01.07.2026, 18:00:00») — 1 место: app/(frontend)/match/[id]/page.tsx;
//   • дата со временем коротким месяцем (`toLocaleString('ru-RU', { month: 'short'… })`
//     → «1 июл., 18:00») — 1 место: app/(frontend)/child/page.tsx (там правило жило
//     ещё и СВОЕЙ строкой `const date = (iso) => …` прямо в экране).
//
// Гейт lib/canonRules.gates.test.ts ловил только ТОЧНУЮ строку опций канона, поэтому
// эти восемь форм прошли мимо — и вернуть копию было нельзя. Теперь ловит гейт
// lib/formatDate.gates.test.ts: любое форматирование даты вне канона.
//
// ЧТО ИЗМЕНИЛОСЬ В ВИДЕ. Вид даты — ТОТ ЖЕ, что был (та же опция локали, та же зона
// устройства, та же разборка значения). Изменилось ОДНО: на пустом или неразбираемом
// значении вместо мусора на экране («Invalid Date», а на `null` — «01.01.1970, 00:00:00»)
// показывается тот же прочерк, что и у давно канонизированной длинной даты. Это
// необработанный край: значение на экране не «прочиталось», а превратилось в текст
// прочитаться неудачно. Правило прежнее — «показать дату в интерфейсе», — оно просто
// теперь одно и оно не врёт на мусоре.
//
// ЗОНА ВРЕМЕНИ — по-прежнему зона УСТРОЙСТВА (решение владельца не принято:
// docs/PENDING_FOLLOWUPS.md, пункт «Даты на экранах…»). Время школы (Europe/Moscow) —
// отдельное правило, web/src/lib/notifications/describe.ts.

/** Дата без времени: «1 июля 2026 г.». Пустое/мусор — прочерк. */
export const formatRuDate = (iso: string | null | undefined): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
}

/** Короткая дата: «01.07.2026». Пустое/мусор — прочерк. */
export const formatRuShortDate = (iso: string | null | undefined): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('ru-RU')
}

/** Дата со временем: «1 июля, 18:00». Пустое/мусор — пустая строка. */
export const formatRuDateTime = (iso: string | null | undefined): string => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
}

/**
 * Дата со временем полной формой: «01.07.2026, 18:00:00».
 * Пустое/мусор — пустая строка.
 */
export const formatRuDateTimeSeconds = (iso: string | null | undefined): string => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('ru-RU')
}

/**
 * Дата со временем коротким месяцем: «1 июл., 18:00».
 * Пустое/мусор — пустая строка.
 */
export const formatRuDateTimeShortMonth = (iso: string | null | undefined): string => {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * Название месяца с годом: «январь 2026 г.» — по строке «YYYY-MM».
 *
 * Отдельное правило от formatRuDate: показывается МЕСЯЦ, а не день. Раньше оно
 * было написано инлайном в экране оплат бухгалтера — и там же жил разбор месяца из
 * query-параметра (lib/clientInput.ts, parseMonthParam).
 */
export const formatMonthLabel = (month: string): string => {
  const d = new Date(`${month}-01T00:00:00`)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' })
}
