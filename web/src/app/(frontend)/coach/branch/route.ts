import config from '@payload-config'
import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import { isFullOwner } from '@/access/roles'
import { parseIdNumber } from '@/lib/clientInput'
import { BRANCH_CTX_COOKIE } from '@/lib/branchContext'
import { readJsonBody } from '@/lib/requestBody'

// POST { branchId: number | null } → выбор контекста филиала владельцем (M5 PR-D).
// null/невалидное = сброс («все филиалы»). Только owner: у остальных ролей скоуп
// задаётся authz, а не cookie.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    // Селектор филиала — фича живого владельца (cookie honored только для isFullOwner,
    // см. lib/ownerBranch); для демо инертна. Приводим к isFullOwner для единообразия.
    if (!user || !isFullOwner(user)) return NextResponse.json({ ok: false }, { status: 401 })

    // Тело — через канон (lib/requestBody.ts): битое или не-объектное тело — пустой
    // объект, и маршрут сам отвечает как «сброс контекста».
    const body = await readJsonBody(req)
    // Идентификатор филиала — по канону (lib/clientInput.ts): положительное целое.
    const branchId = parseIdNumber(body.branchId)

    const res = NextResponse.json({ ok: true })
    if (branchId != null) {
      res.cookies.set(BRANCH_CTX_COOKIE, String(branchId), {
        httpOnly: true,
        sameSite: 'lax',
        // Как и session-cookie: сайт только HTTPS (аудит #057, вектор d).
        secure: true,
        path: '/',
        maxAge: 60 * 60 * 24 * 365,
      })
    } else {
      res.cookies.set(BRANCH_CTX_COOKIE, '', { path: '/', maxAge: 0, secure: true })
    }
    return res
  } catch (err) {
    console.error('[coach/branch]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
