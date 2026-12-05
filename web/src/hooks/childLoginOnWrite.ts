import type { CollectionBeforeChangeHook } from 'payload'

import { childLoginEmail, isChildLoginEmail, normalizeChildLogin } from '@/lib/childLogin'

// Нормализация логина ребёнка при ЛЮБОЙ записи (ADR-0011: правило — в одном месте).
//
// Правило «логин ребёнка» канонизировано в lib/childLogin.ts. Здесь — серверная
// точка, где оно применяется к записи, поэтому ЗАПИСАТЬ его может только сервер:
//
//   • логин приводится к строчным — как это делает запись из приложения
//     (app/(frontend)/account/child-account/route.ts). Раньше приведение жило
//     ТОЛЬКО в маршруте, и запись владельцем (админка Payload, поле users.login
//     доступно owner'у) писала логин как есть. Чтение при входе всегда приводит
//     введённое к строчным и ищет `login equals <строчные>` ⇒ логин, заданный
//     владельцем с заглавной («Ivan»), не находился НИКОГДА: ребёнок был заперт в
//     своём аккаунте без внятной причины — ни страница входа, ни журнал об этом
//     не говорили;
//
//   • синтетический адрес аккаунта (производится от логина) обновляется, когда
//     логин изменился. Раньше адрес при правке логина не трогали, и он оставался
//     по старому логину: (а) адрес переставал соответствовать логину; (б) если
//     старый логин занимал другой ребёнок, повторное занятие логина роняло запись
//     по уникальности users.email — родитель получал «{ ok: false }» без причины.
//
// ⚠️ Адрес, заданный владельцем РЕАЛЬНЫМ (не синтетическим), не трогается: у
// ребёнка может быть настоящая почта. Пустой адрес — тоже: поле email у auth
// обязательное, и «нет адреса» в приложении не создаётся (см. lib/childLogin.ts).
//
// ⚠️ Форму логина здесь НЕ проверяем и логин не отвергаем: это правило для ввода
// родителя (lib/childLogin.ts, parseChildLogin). Владелец в админке вправе задать
// любой логин — в том числе с «@», и вход для таких логинов работает
// (app/(frontend)/auth/password-login/route.ts).
export const childLoginOnWrite: CollectionBeforeChangeHook = async ({ data, originalDoc }) => {
  if (!data) return data
  const raw = data.login
  if (typeof raw !== 'string') return data

  const login = normalizeChildLogin(raw)
  if (!login) return data
  data.login = login

  // Адрес, который в итоге сохранится: присланный — иначе уже сохранённый.
  const email =
    typeof data.email === 'string'
      ? data.email
      : typeof originalDoc?.email === 'string'
        ? originalDoc.email
        : undefined
  if (isChildLoginEmail(email)) data.email = childLoginEmail(login)

  return data
}
