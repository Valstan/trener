import type { MetadataRoute } from 'next'

import { SITE_URL } from '@/lib/site'

// robots.txt: индексируем публичную витрину, закрываем всё за логином и служебное.
// Файл в КОРНЕ app/ (не в (frontend)) — G12: иначе Next отдаст его по вложенному
// пути, а не по /robots.txt.
//
// Адрес карты — общий канон публичного адреса (web/src/lib/site.ts).
const robots = (): MetadataRoute.Robots => ({
  rules: [
    {
      userAgent: '*',
      allow: ['/', '/privacy'],
      disallow: [
        '/admin',
        '/api/',
        '/auth/',
        '/login',
        '/join/',
        '/onboarding/',
        '/pending',
        '/parent',
        '/coach',
        '/child',
        '/chat',
        '/account',
        '/match/',
        '/cron/',
      ],
    },
  ],
  sitemap: `${SITE_URL}/sitemap.xml`,
})

export default robots
