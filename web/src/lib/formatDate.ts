// КАНОН «показать дату в интерфейсе» (ADR-0011: одно правило — одно место).
//
// Два правила, и у каждого были копии в других файлах:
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
// ⚠️ Короткая дата (`toLocaleDateString('ru-RU')` без опций) — это ОТДЕЛЬНОЕ правило
// (другой вид: «01.07.2026»), и оно тоже в нескольких местах. Сводить его — изменение
// поведения на пустом значении (сейчас там «Invalid Date» на экране), поэтому оно
// оставлено как есть → docs/PENDING_FOLLOWUPS.md.
//
// ⚠️ Дата СО ВРЕМЕНЕМ — копии этого правила тоже не побайтно одинаковы (найдено при
// разведке нити #1374, 05.12). Гейт lib/canonRules.gates.test.ts ловит только ТОЧНУЮ
// строку опций канона, поэтому эти две формы прошли мимо:
//   • app/(frontend)/match/[id]/page.tsx — `toLocaleString('ru-RU')` без опций
//     («01.07.2026, 18:00:00»);
//   • app/(frontend)/child/page.tsx — `toLocaleString('ru-RU', { …, month: 'short', … })`
//     («1 июл., 18:00»).
// Зона времени у них, как и у канона, — зона устройства: расходится ВИД, а не смысл.
// Сведение — изменение внешнего поведения (вид даты на экране), то есть решение
// владельца → docs/PENDING_FOLLOWUPS.md (пункт «Даты на экранах…»).

/** Дата без времени: «1 июля 2026 г.». Пустое/мусор — прочерк. */
export const formatRuDate = (iso: string | null | undefined): string => {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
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
