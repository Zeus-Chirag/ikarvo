# Ikarvo owner setup — the accounts only you can create

Everything in the app is code-complete. The rows in **Integrations** are honest about what is missing; this page is the checklist for the credentials that a human must register with each provider. You need this once; after that every customer connects their own account with one click.

Rules of thumb: add variables in Vercel → Project → Settings → Environment Variables (Production), then redeploy once with `npx vercel deploy --prod --yes`. Never paste secrets into chat or into the repo.

## 1. Google Search Console + GA4 (the flagship)

1. console.cloud.google.com → create/select a project (e.g. `ikarvo-prod`).
2. APIs & Services → Library → enable **Google Search Console API** and **Google Analytics Admin API** + **Google Analytics Data API**.
3. APIs & Services → OAuth consent screen → External → add scopes:
   `https://www.googleapis.com/auth/webmasters.readonly` and `https://www.googleapis.com/auth/analytics.readonly`.
   While the app is in **Testing**, refresh tokens expire after 7 days — publish the app (or add yourself as a test user and reconnect weekly).
4. Credentials → Create credentials → **OAuth client ID** → Web application.
   Authorised redirect URI: `https://ikarvo.vercel.app/api/google/callback`
5. Add to Vercel: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. (`SESSION_SECRET` is already set.)
6. Redeploy, open Integrations → Google → **Connect** → approve. The pill turns green only after the app has verified access against both APIs (Test button).
7. Prove the data: open Marketing → Analytics; it shows 28d vs prior 28d Search Console and GA4 numbers.

## 2. Meta ads (Facebook / Instagram publishing + campaigns)

1. developers.facebook.com → create an app (type: Business).
2. Add products: **Marketing API** and **Facebook Login for Business**.
3. OAuth redirect: `https://ikarvo.vercel.app/api/meta/callback`.
4. Add `META_APP_ID`, `META_APP_SECRET`. App review is required for `ads_management`/`pages_manage_posts` on live accounts.

## 3. Social publishing

Each channel needs its own developer app; the Integrations page names the exact keys per channel:

| Channel | Keys | Redirect / note |
|---|---|---|
| X | `X_CLIENT_ID`, `X_CLIENT_SECRET`, `X_BEARER_TOKEN` | callback `/api/publish/social/x` |
| LinkedIn | `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | needs `w_member_social` |
| Facebook | `META_APP_ID`, `META_APP_SECRET`, `FACEBOOK_PAGE_ID`, `FACEBOOK_PAGE_TOKEN` | page token |
| Instagram | same Meta app + `INSTAGRAM_BUSINESS_ID` | Business account required |
| TikTok | `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` | content posting API |
| Threads / Bluesky | `THREADS_*`, `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | app password for Bluesky |

## 4. CMS auto-publishing

One set of keys per CMS; the row shows them click-to-copy. WordPress needs `WORDPRESS_URL`, `WORDPRESS_USER`, `WORDPRESS_APP_PASSWORD`; Webflow `WEBFLOW_TOKEN` + `WEBFLOW_COLLECTION_ID`; Ghost `GHOST_URL` + `GHOST_ADMIN_KEY`; Sanity `SANITY_PROJECT_ID` + `SANITY_DATASET` + `SANITY_TOKEN`; HubSpot `HUBSPOT_TOKEN`; Wix `WIX_API_KEY` + `WIX_SITE_ID`; Medium `MEDIUM_TOKEN`.

## 5. Billing and email

- Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (webhook `/api/billing/webhook`).
- Telegram / WhatsApp alerts: `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`, `WHATSAPP_TOKEN` + `WHATSAPP_PHONE_ID`.
- Vercel account linking: `VERCEL_CLIENT_ID`, `VERCEL_CLIENT_SECRET` (or let users paste a token).

## Verify after adding keys

```
curl -s https://ikarvo.vercel.app/api/integrations -H "Cookie: <your session>" | jq '.connections'
curl -s -X POST https://ikarvo.vercel.app/api/integrations/test \
  -H "Cookie: <your session>" -H 'content-type: application/json' \
  -d '{"provider":"google"}' | jq
```

A green pill is only shown after a live provider call succeeds — if a row still says Needs keys, the variable name in the row is the one the server did not find.
