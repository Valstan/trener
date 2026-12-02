import config from '@payload-config'
import { getPayload } from 'payload'
import { NextResponse } from 'next/server'

import { isDemo, isParent } from '@/access/roles'
import { activeDocument } from '@/lib/legal'
import { operatorFromBranch } from '@/lib/operator'
import { buildConsentWithdrawnMessage } from '@/lib/push/message'
import { pushToUsers } from '@/lib/push/fanout'
import { networkOwners } from '@/lib/push/owners'
import { relId } from '@/lib/relId'
import { clientMeta } from '@/lib/requestMeta'

// POST → отзыв согласия родителем (D-016 §5: отзыв — на сайте, дешевле сразу, чем
// прикручивать после первой просьбы). Механика:
//   • журнальная запись action=withdrawn (та же неизменяемая коллекция; ссылается
//     на версию/хэш, под которыми подписывались, — отзыв НЕ удаляет историю);
//   • операционная запись consents удаляется → consentGate снова заведёт родителя
//     на экран согласия (без согласия работа с данными ребёнка невозможна);
//   • push-подписки родителя удаляются: доставка после отзыва недопустима (#057 (f)),
//     а endpoint — тоже ПДн, которые после отзыва хранить незачем;
//   • пуш владельцам — школа должна узнать об отзыве сразу.
export const dynamic = 'force-dynamic'

export const POST = async (req: Request): Promise<Response> => {
  try {
    const payload = await getPayload({ config })
    const { user } = await payload.auth({ headers: req.headers })
    if (!user || !isParent(user)) return NextResponse.json({ ok: false }, { status: 401 })

    const consents = await payload.find({
      collection: 'consents',
      where: { parent: { equals: user.id } },
      limit: 10,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    if (!consents.docs.length) return NextResponse.json({ ok: false, reason: 'no-consent' }, { status: 409 })

    // Под чем подписывались: последняя журнальная запись signed; для легаси-согласий
    // (до D-016, журнала нет) ссылаемся на действующую версию документа.
    const lastSigned = await payload.find({
      collection: 'legal-signatures',
      where: {
        and: [
          { signer: { equals: user.id } },
          { kind: { equals: 'parent_consent' } },
          { action: { equals: 'signed' } },
        ],
      },
      sort: '-signedAt',
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    const signedRef = lastSigned.docs[0] ?? null
    const fallbackDoc = signedRef ? null : await activeDocument(payload, 'parent_consent')
    const documentId = signedRef ? relId(signedRef.document) : (fallbackDoc?.id ?? null)
    if (documentId == null) return NextResponse.json({ ok: false, reason: 'no-document' }, { status: 409 })

    const branchId = relId(user.branch)
    // disableErrors: «нет такого филиала» — null (журнальная запись без филиала), а
    // сбой базы — исключение: раньше `.catch(() => null)` тихо писал в НЕИЗМЕНЯЕМЫЙ
    // журнал отзыва согласия запись без реквизитов оператора, и по журналу это было
    // не видно (а снимок реквизитов — часть юридического факта).
    const branch =
      branchId != null
        ? await payload.findByID({
            collection: 'branches',
            id: branchId,
            depth: 0,
            overrideAccess: true,
            disableErrors: true,
          })
        : null

    const meta = clientMeta(req)
    await payload.create({
      collection: 'legal-signatures',
      data: {
        kind: 'parent_consent',
        action: 'withdrawn',
        document: Number(documentId),
        contentHash: signedRef?.contentHash ?? fallbackDoc?.contentHash ?? '',
        branch: branch?.id ?? null,
        signer: user.id,
        signedAt: new Date().toISOString(),
        ip: meta.ip,
        userAgent: meta.userAgent,
        requisitesSnapshot: branch ? (operatorFromBranch(branch) as unknown as Record<string, unknown>) : undefined,
      },
      overrideAccess: true,
    })

    await payload.delete({
      collection: 'consents',
      where: { parent: { equals: user.id } },
      overrideAccess: true,
    })

    // Defense-in-depth к фильтру в sendPushToUser: удаляем и push-подписки отозвавшего.
    // Endpoint подписки — тоже персональные данные, и после отзыва хранить их незачем;
    // вдобавок это снимает доставку даже тому пути, который фильтр по согласию обойдёт
    // (будущий sender, ручной вызов, ручная запись Devices). Клиент подпишется заново
    // сам, когда родитель вернётся и нажмёт кнопку (подписка по жесту — требование
    // браузеров), так что восстановление после повторного согласия — одно касание.
    const droppedDevices = await payload
      .delete({
        collection: 'devices',
        where: { user: { equals: user.id } },
        overrideAccess: true,
      })
      .then((res) => (Array.isArray(res.docs) ? res.docs.length : 0))
      // Отказ не роняет уже сделанный отзыв (журнал и consents записаны), но он
      // НЕ МОЛЧИТ: иначе в журнале стояло бы «удалено 0», а подписки остались бы
      // живыми — и по журналу это было не отличить от «подписок не было».
      .catch((err) => {
        payload.logger.error({ err, userId: user.id }, '[consent-withdraw] push-подписки не удалены')
        return 0
      })

    // Школа должна узнать об отзыве сразу (best-effort).
    //
    // Демо-изоляция (D-029/#166): набор владельцев сети ГЛОБАЛЬНЫЙ, и живой
    // владелец проходит мимо фильтра по адресату — поэтому отбирать надо у
    // источника: отзыв демо-родителя (витрина) уходит демо-владельцам, а не
    // живому. Правило — в каноне (lib/push/owners.ts).
    try {
      const owners = await networkOwners(payload, isDemo(user))
      const message = buildConsentWithdrawnMessage()
      await pushToUsers(payload, owners, message, {
        context: { userId: user.id },
        errorText: '[consent-withdraw] пуш владельцам не отправлен',
      })
    } catch (err) {
      payload.logger.warn({ err }, '[consent-withdraw] пуш владельцам не отправлен')
    }

    payload.logger.info(
      { userId: user.id, droppedDevices },
      '[consent-withdraw] согласие отозвано (журнал + удаление consents и push-подписок)',
    )
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[account/consent-withdraw]', err)
    return NextResponse.json({ ok: false }, { status: 500 })
  }
}
