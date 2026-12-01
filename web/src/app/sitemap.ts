import type { MetadataRoute } from 'next'

import { SITE_URL } from '@/lib/site'

// sitemap.xml: только публичные страницы. Пер-филиальные варианты политики
// (/privacy?branch=N) не перечисляем — это одна страница с параметром, а списка
// филиалов на этапе сборки нет (страница динамическая, БД при build недоступна).
//
// Базовый адрес — общий канон (web/src/lib/site.ts): публичный адрес школы с
// ПРОД-дефолтом (dev-сборка тоже называет школу её настоящим именем). Это НЕ база
// для ссылок в письмах (web/src/lib/serverBase.ts) — у того правила дефолт другой.
const sitemap = (): MetadataRoute.Sitemap => {
  const base = SITE_URL.replace(/\/+$/, '')
  return [
    { url: `${base}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/privacy`, changeFrequency: 'yearly', priority: 0.3 },
  ]
}

export default sitemap
