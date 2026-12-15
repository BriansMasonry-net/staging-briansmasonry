# staging-briansmasonry

Astro rebuild of briansmasonry.net — staging.

Part of the TBOX Studio WordPress → Astro migration. Replaces a WordPress 7.1 /
Elementor 4.1.5 site hosted on Cloudways.

## Run locally

    npm install
    cp .dev.vars.example .dev.vars   # add a Resend key to send mail locally
    npm run dev      # http://localhost:4321
    npm run build    # -> dist/
    npm run preview  # wrangler dev, against the built Worker

## Structure

    src/layouts/Base.astro       design tokens + global CSS
    src/components/              Header, Footer, Hero, EstimateForm,
                                 Testimonials, Gallery, ServiceHero,
                                 ServiceGrid, Faq, ClosingCta
    src/pages/                   index + 4 service pages + thank-you
    src/pages/api/contact.ts     saves the estimate form to Neon, posts it to Resend
    src/pages/admin/             Harjit's quote admin (see "Quote admin")
    wrangler.jsonc               Worker config for Cloudflare deploys
    src/components/Seo.astro     every <head> metadata tag, one file
    src/components/Analytics.astro   Google Ads tag, carried from the old site
    seo.config.ts                site-wide SEO + NAP, single source of truth
    bin/check-seo.mjs            build-time SEO lint over dist/
    public/robots.txt            carried from the old site
    public/_redirects            old sitemap addresses only (gate 14 owns the rest)
    src/components/Img.astro     responsive <img> from the variant manifest
    src/data/image-manifest.json every size WordPress generated (committed)
    bin/build-image-manifest.mjs regenerates it from the live WP media API
    bin/check-image-weight.mjs   per-page image budget, fails the build

## Where the design came from

CSS values are ported from the live site's Elementor stylesheets, not eyeballed.
Each block carries the originating Elementor element id in a comment.

    post-939.css    global kit    colours, container widths, spacing
    post-1000.css   header template
    post-943.css    home page
    post-1005.css   footer template

Brand tokens: #243F98 blue, #BD2031 red, #F7F7F7 page, 5px radius,
1400px content width, Helvetica stack (Roboto loads on the live site but
does not win the cascade).

## Images

Every image is served from the Backblaze B2 bucket `briansmasonry-img`, fronted
by Cloudflare at `https://img.briansmasonry.net` (AD-9). Nothing is hotlinked to
the WordPress origin.

The host is defined once, in `src/lib/images.js`, exported as `IMG`. Object keys
mirror the old uploads tree with the `wp-content/uploads` prefix dropped, which
keeps the gate 14 images redirect one-to-one:

    /wp-content/uploads/2024/12/stones.png  ->  ${IMG}/2024/12/stones.png

Moved here on 2026-10-24. All 184 objects were copied (not synced) from
`staging-briansmasonry-img`, which still answers at `img.staging.briansmasonry.net`
but is no longer referenced. The `img` DNS record is a proxied CNAME to
`f005.backblazeb2.com`; the transform rule "B2 bucket path for img" adds the
`/file/briansmasonry-img` prefix. The bucket also holds 12 `_derivatives/` files
from the retired gallery project (now `gallery.briansmasonry.net`); they share
no keys with this site.

### The images redirect (gate 14)

A zone Redirect Rule, **"Old WordPress uploads → img.briansmasonry.net"**, sends
`https://briansmasonry.net/wp-content/uploads/*` to the same path on the image
host with a 301. It exists but is **disabled until cutover**: while WordPress is
still the live site, enabling it would also redirect WordPress's own Elementor
stylesheets under `/wp-content/uploads/elementor/` and break the old site.
Enable it in the same sitting as attaching the domain.

## Deploying

**Merging to `main` deploys the live site.** The Worker staging-briansmasonry
serves both briansmasonry.net and staging.briansmasonry.net, and Cloudflare
Workers Builds (connected to this repo) has two triggers:

| Trigger | Branches | Runs | Effect |
|---|---|---|---|
| Deploy main to production | `main` | `npm run build` → `npx wrangler deploy` | live on both hostnames |
| Deploy non-production branches | everything but `main` | `npm run build` → `npx wrangler versions upload` | uploads a version, serves no traffic (`preview_urls` is off) |

Set up on 2026-11-07. Before that the deploy trigger watched a `staging`
branch that never existed, so merges to `main` only uploaded a version and
every release was deployed by hand; for a while production ran an unmerged
branch (#9 brought `main` back in line). The bot comment on a PR says
"Deployment successful" for a version upload too — it does not mean live.

Secrets live on the Worker and carry over to every deploy; neither trigger has
build variables. To roll back, deploy an earlier version:
`npx wrangler versions deploy <version-id>@100% --yes`
(`npx wrangler deployments list` shows the history). The next merge to `main`
deploys again, so revert on `main` as well.

History: the Worker first served only staging.briansmasonry.net (verified 22
October 2026; see docs/review-2026-10-22/REVIEW.md). The client's domain was
attached at cutover.

**Observed 2026-12-15 — the paragraphs above no longer match what is running.
Check all three before any deploy from this repo:**

- The Cloudflare account's Workers custom-domain list shows
  `staging-briansmasonry` attached to `staging.briansmasonry.net` only. The
  apex `briansmasonry.net` is not attached to this Worker, yet `wrangler.jsonc`
  still declares it as a custom domain, so a `wrangler deploy` from this config
  would try to attach the client's production domain.
- https://briansmasonry.net/ answers with a 13-address Astro build that is not
  in this repository on any branch: /about/, /contact/, /our-work/,
  /service-areas/, /concrete-interlock/, /parging-foundations/,
  /steps-porches/ and /stone-flagstone/ exist there and not here, and its
  titles and copy differ ("since 1996", Dundalk). Deploying `main` onto the
  apex would replace that site with this six-page build and 404 every one of
  those addresses.
- Public DNS has no record for `staging.briansmasonry.net` or
  `img.briansmasonry.net`, and the deploy account's API token cannot see a
  `briansmasonry.net` zone. Staging cannot be checked from outside,
  and every image this build references from `img.briansmasonry.net` fails
  until that record exists.

Until the owner confirms which source the live site is built from, treat
`main` here as not-production and do not merge to it expecting a live deploy.

`wrangler.jsonc` sets `workers_dev: false` and `preview_urls: false` — without
them every deploy publishes the client's unfinished site on a public
`*.workers.dev` URL.

`public/_headers` carries the staging noindex. It is scoped to the staging
hostname on purpose: the client's real domain is attached to this same Worker at
cutover, and an unscoped `/*` rule would carry noindex onto the production site
and deindex the business. It lives in `public/` so it survives every deploy — an
earlier build served that header from a file that existed only in build output,
and the first redeploy silently dropped it.

Runtime secrets (`RESEND_API_KEY`) are Worker secrets, not build variables, and
persist across deploys. `wrangler deploy` does not touch them.

## Known gaps

1. Service page titles stay as the old site had them ("Chimney Repair &
   Rebuilds – Brian's Masonry"). PR #3 proposed "… in the GTA | Brian's
   Masonry"; that change was held back so the cutover does not move titles
   and addresses on the same day. Revisit it once rankings settle.

2. The four service pages and thank-you are styled by inference. Their own
   Elementor stylesheets return 404 on the live server:
   post-1097, post-1101, post-1109, post-1115, post-1078.
   Regenerating them in Elementor would allow an exact port.

3. Delivery to the client's own inbox is proven to the Yahoo server, not to
   the inbox. On 2026-10-24 a test lead (Resend id 01a16f4d-18e0-…) went from
   forms@brandingcentres.com to briansmasonry@ymail.com with the visitor as
   Reply-To, and Resend reports it delivered. Whether Yahoo filed it in the
   inbox or in spam is only visible from Brian's side.


## Quote admin (/admin/)

Every estimate-form submission is saved to Neon before it is emailed, and
Harjit manages them at `/admin/`: a list filtered by status (new / contacted /
won / lost) with search, and a page per quote for status and notes. The
notification email links straight to the quote.

    src/pages/admin/          login, list, quote detail, logout (on-demand)
    src/middleware.ts         every /admin/ page but login needs a session
    src/lib/admin-auth.ts     email codes, passwords + signed session cookie
    bin/admin-password.mjs    makes an ADMIN_PASSWORDS entry for one person
    src/lib/quotes.ts         Neon queries
    src/lib/attribution.ts    lead source: Google Ads / organic / direct …
    src/components/LeadSourceCapture.astro   records where each visitor arrived
    db/schema.sql             the quotes table (lead-source columns: see below)

**Database.** Neon project `briansmasonry` (delicate-pine-99135095, org
Branding, aws-us-east-1), database `neondb`, table `quotes`. The Worker uses
Neon's HTTP driver, one fetch per query. Saving fails open: if Neon is down
the email still goes and the quote is just missing from the list. A
double-submit within ten minutes returns the existing row instead of adding
a second.

**Login.** The person enters their email and, if they have one, a password.
Without a password, an address in `ADMIN_EMAILS` gets a 6-digit code (from
`CONTACT_FROM`, via Resend) that lasts ten minutes and dies after five wrong
tries, five codes an hour per address. With a password, it is checked against
that address's entry in `ADMIN_PASSWORDS` (PBKDF2-SHA256, 100 000 rounds;
only the hash is stored), ten wrong tries an hour per address. Either way
the address must be in `ADMIN_EMAILS`. Success sets a 30-day `bm_admin`
cookie (HttpOnly, Secure, SameSite=Lax, Path=/admin) signed with
`SESSION_SECRET`. Every request re-checks the allowlist, so removing an
address ends that access immediately; rotating `SESSION_SECRET` signs
everyone out. The page answers the same way for allowed and unknown
addresses, with or without a password on file. Admin POSTs also require a
same-origin `Origin` header. Missing secret or allowlist means nobody can
sign in.

Brian (briansmasonry@ymail.com) signs in with a password, added 2026-11-06
because a one-time code to a Yahoo inbox was one email too many. Harjit uses
the code. To set or reset a password: `node bin/admin-password.mjs
<email>` prints a generated password once and the `email:hash` entry; put
the entry in `ADMIN_PASSWORDS` (comma-separated with the others) and deploy.

Cloudflare Access was the first choice for the login and is not used: the
account has no Zero Trust organisation and the deploy token cannot create one.

**Lead source.** Each quote shows whether it came from Google Ads, an organic
search (and which engine), social, another site, or direct, plus the exact
address the visitor landed on — query string and `gclid` included — and the
outside page that sent them. The list shows it as a badge next to each `#id`;
the notification email carries it too. Search takes `#12` for one quote, or
any piece of a landing address (`gclid`, a campaign ID).

How it is captured: `LeadSourceCapture.astro` runs on every public page and
keeps, in the visitor's localStorage for 90 days, the latest visit that came
from somewhere (an ad click, a tagged link, another site) and, separately, the
latest Google Ads click. Moving between pages never replaces it, nor does a
later direct visit. The estimate form posts both; `/api/contact` keeps only
addresses on this site. Without JavaScript the page the form was sent from
(with its query string) stands in. The channel is worked out at display time
in `src/lib/attribution.ts`, so a rule change re-labels old quotes too.

Google Ads is recognised by `gclid` / `gbraid` / `wbraid` / `gad_source`, or
`utm_source=google` with a paid `utm_medium`. That depends on auto-tagging
being on in the Ads account (the default): an untagged ad click looks exactly
like an organic Google search. When a visitor clicked an ad and later came back
another way, the quote shows the earlier ad click as well — Google Ads will
count that lead even though the last visit was organic.

Quotes saved before 2026-11-07 had no source: the old `source` column held
only the form page with its query string stripped, so the gclid is gone.
Quotes 1–10 were filled in afterwards from Cloudflare's logs: the zone's HTTP
request log (visitor IP, pages, times) and Web Analytics (referring site, for
a sample of page views). Neither keeps query strings on this plan, so a visit
from Google shows as "Google · ad or organic unknown", never as organic. How
each one was worked out is in its `source_note`, shown on the quote page. A
quote with a `source_note` is never classed as organic search unless its
landing URL carries a query string.

The lead-source columns (`landing_url`, `referrer`, `ad_click_url`,
`ad_click_at`) are at the end of `db/schema.sql`. **Apply them to the
production database before deploying this code** — the insert names them, and
until they exist every save fails (open: the email still goes, the quote is
missing from the list). They are additive with defaults, so the code already
running is unaffected by them.

| Variable | Where | Notes |
|---|---|---|
| `DATABASE_URL` | Worker secret | Neon pooled connection string; without it the form still emails and the admin says it isn't connected |
| `SESSION_SECRET` | Worker secret | 32+ random characters (`openssl rand -hex 32`) |
| `ADMIN_EMAILS` | Worker secret | comma-separated; currently harjit@brandingcentres.com and briansmasonry@ymail.com. A secret rather than a plain variable so `wrangler deploy` can't wipe it |
| `ADMIN_PASSWORDS` | Worker secret, optional | comma-separated `email:pbkdf2$…` entries from `bin/admin-password.mjs`; currently Brian's. Nobody needs one — an address without an entry gets a code |

`/admin/` is excluded from the sitemap and sends `noindex` and `no-store` on
every response.

## Contact form → Resend

`src/pages/api/contact.ts` takes the estimate form, saves it to Neon (see
"Quote admin") and sends it with Resend. Apart from `/admin/` it is the only
on-demand route on the site; every content page carries
`export const prerender = true` and is served as a file. The route carries
`export const prerender = false` — a prerendered API route ships as a static
file and silently accepts nothing.

### Addressing

    From ......  forms@brandingcentres.com — the shared agency domain
    To ........  the client's inbox (briansmasonry@ymail.com)
    Reply-To ..  the visitor, so hitting reply answers the customer

**This site sends from the shared domain, the stack default (AD-3).** Until
2026-10-24 it sent from briansmasonry.net itself, as a documented exception:
the zone publishes no MX and no apex SPF, so there was no client mail to
protect. That stopped working when briansmasonry.net dropped off Resend — the
Worker's key, restricted to that domain, began failing with "The associated
domain with your API key is not verified" — and the Resend plan is at its
domain limit, so it could not be re-added. The DKIM and `send.` records on the
zone are left in place, unused. To go back to the client's own domain: free a
domain slot on Resend, re-add briansmasonry.net (its DKIM value will change),
create a key restricted to it, and set `CONTACT_FROM`.

The visitor's address is never put in From — receiving servers read that as
forgery — it goes in Reply-To. (The gate-11 note in wp-15 says Reply-To should
be the client's own address; that would have Brian replying to himself, so this
build sends the visitor instead. Set CONTACT_REPLY_TO to override.)

### Configuration

`RESEND_API_KEY` goes on the Worker under **Settings → Variables & Secrets** as
a **secret**. A key added under Build settings is present while the build runs
and absent when the route executes: the build passes and the form fails in
production. Locally it comes from `.dev.vars` (git-ignored; see
`.dev.vars.example`).

| Variable | Where | Default |
|---|---|---|
| `RESEND_API_KEY` | Worker secret | none — the route 500s without it |
| `CONTACT_FROM` | Worker variable | `Brian's Masonry Website <forms@brandingcentres.com>` |
| `CONTACT_TO` | Worker variable | `briansmasonry@ymail.com` |
| `CONTACT_REPLY_TO` | Worker variable | the visitor's own address |
| `TURNSTILE_SECRET_KEY` | Worker secret, optional | unset — no challenge |
| `PUBLIC_TURNSTILE_SITE_KEY` | build variable, optional | unset — no widget |

Turnstile is off until both halves are set. Set both or neither: the widget
only renders with the site key, and the route only verifies with the secret.

Three things run regardless of Turnstile:

- a **honeypot** field, deliberately NOT named `company` — browser address
  autofill maps that name to `organization` and would fill it for a real
  person, silently binning the lead;
- a **per-IP cap** of 5 posts an hour, counted in the Worker's existing SESSION
  KV namespace. It fails open: if KV is unavailable the lead still goes
  through, because losing a customer costs more than receiving a spam message;
- an **idempotency key** derived from the submission itself, so a double-click
  or a retry after a timeout collapses into one email at Resend.

A WAF rate-limit rule on the same Cloudflare account is still the hard edge.

### Responses

| Case | JSON caller | Form post |
|---|---|---|
| accepted | `202 {ok, id}` | `303 → /thank-you/` |
| honeypot filled | `202 {ok}` (dropped) | `303 → /thank-you/` (dropped) |
| missing/invalid fields | `400 invalid` | `303 → <page>?error=invalid#<form id>` |
| body over 64 KB | `413 toobig` | `303 → ...?error=toobig` |
| challenge failed | `403 challenge` | `303 → ...?error=challenge` |
| over 5 posts/hour from one IP | `429 toomany` | `303 → ...?error=toomany` |
| key missing at runtime | `500 server` | `303 → ...?error=server` |
| Resend busy (429/5xx/quota) | `503 busy` | `303 → ...?error=busy` |
| Resend silent past 12s | `504 busy` | `303 → ...?error=busy` |
| Resend rejected the send | `502 send` | `303 → ...?error=send` |
| not POST | `405` | `405` |

The form posts without JavaScript. A small inline script only turns `?error=`
into a message above the form. Form-encoded posts must carry an `Origin`
header — Astro's CSRF check rejects them otherwise, which browsers satisfy but
`curl` does not unless you pass `-H 'Origin: ...'`.

### Proof

    curl -s -o /dev/null -w '%{http_code}\n' -X POST \
      https://<preview-host>/api/contact \
      -H 'Content-Type: application/json' \
      -d '{"name":"Test","email":"you@example.com","phone":"4162444113"}'

    curl -s https://api.resend.com/emails/<id> -H "Authorization: Bearer $RESEND_API_KEY" \
      | jq '{id,from,to,reply_to,subject,last_event}'

Then open the message in the client's inbox and hit reply: it must address the
client, not the sending domain. Re-check `dig +short MX briansmasonry.net` and
`dig +short TXT briansmasonry.net` against the gate 0.3 baseline — every gate
that touches mail re-proves the client's own mail survived it.


## What is deployed, and where the key lives

    Worker ............ staging-briansmasonry (Cloudflare account
                        Ash@brandingcentres.com's, 47a8235...)
    Addresses ......... https://briansmasonry.net (live; cut over 2026-10-24,
                        rolled back to WordPress the same day, live again
                        since 2026-10-27)
                        https://staging.briansmasonry.net (noindex)
                        www, http:// and no-trailing-slash addresses 301 to
                        the apex via zone redirect rules; Always Use HTTPS on.
    Quote admin ....... https://briansmasonry.net/admin/ (see "Quote admin")
    Rollback .......... remove the briansmasonry.net Custom Domain (and take
                        it out of wrangler.jsonc routes), re-create
                        A briansmasonry.net 134.122.42.18 (proxied), and
                        disable the three zone redirect rules (uploads →
                        image host, www → apex, trailing slash). WordPress on
                        Cloudways is still running at that address. Browsers
                        that saw the uploads 301 cache it, so after a rollback
                        have WordPress regenerate Elementor CSS (Elementor →
                        Tools → Regenerate Files & Data).
    Secret ............ RESEND_API_KEY, secret_text on the Worker
    Resend API key .... "staging-briansmasonry worker — brandingcentres.com",
                        sending_access, restricted to brandingcentres.com
                        (created 2026-10-24; replaces the briansmasonry.net key)
    Sending domain .... brandingcentres.com, verified on Resend.
                        briansmasonry.net is no longer on Resend. Its old
                        records remain in the client's zone, unused:
                          TXT resend._domainkey  (DKIM)
                          TXT send               v=spf1 include:amazonses.com ~all
                          MX  send  10           feedback-smtp.us-east-1.amazonses.com
                        The apex carries none of these and must stay that way.

`wrangler.jsonc` sets `workers_dev: false` and `preview_urls: false` on
purpose. Without them every `wrangler deploy` re-enables a public
`*.workers.dev` hostname and per-version preview URLs, which puts the client's
unfinished site on the open internet under a second name. Note that wrangler
reads its deploy config from the adapter's generated `dist/server/wrangler.json`,
so if those flags ever stop taking effect, turn the subdomain off directly:

    curl -X POST -H "Authorization: Bearer $CF_API_TOKEN" \
      -H 'Content-Type: application/json' --data '{"enabled":false,"previews_enabled":false}' \
      https://api.cloudflare.com/client/v4/accounts/<account>/workers/scripts/staging-briansmasonry/subdomain

Secrets cannot be changed while an undeployed version exists — `wrangler secret
put` fails with "deploy the latest version first". Deploy, then set secrets.

That bites here because Workers Builds uploads an undeployed version on every
feature-branch push. Do not reach for `wrangler versions secret put` to get
around it: it copies the code of the most recently *uploaded* version, not the
deployed one, so it silently turns a secret change into a feature-branch
deploy (version 9453973f, 2026-11-06, was made that way and left undeployed).
What works instead, as done on 2026-11-06 to add Brian to `ADMIN_EMAILS`:

1. `GET /accounts/<account>/workers/workers/faa0c28d7baa44d79b3dec14dfd13f8d/versions/<deployed id>?include=modules`
   returns the deployed version with its module contents.
2. Rebuild the deployed commit, confirm `dist/client` matches the live site
   byte for byte, and register its manifest with `assets-upload-session`
   (wrangler's hash: BLAKE3 of `base64(content) + extension`, first 32 hex
   chars). Empty `buckets` in the reply proves the files are already stored.
3. `POST …/versions` (same beta endpoint) with those modules, the assets
   `jwt`, every unchanged binding as `{type: "inherit", version_id: <deployed id>}`
   and the changed secret as a new `secret_text`; then deploy that version
   with `POST /workers/scripts/staging-briansmasonry/deployments`.

When the code changes anyway, none of that is needed: `wrangler versions
upload`, then `wrangler versions secret put` (it now copies your upload),
then `wrangler versions deploy`.

### Proven on 2026-09-04

    route deployed ............ yes, /api/contact answers on staging
    prerendered ............... no
    secret at runtime ......... yes, Worker secret (not a build variable)
    build-time key inlining ... none — a canary key in the build env does not
                                appear anywhere in dist/
    GET / bad fields / 64KB ... 405 / 400 / 413, no mail sent
    honeypot .................. 202, dropped, no mail sent
    rate limit ................ 6th post in an hour returns 429
    one real submission ....... 202, Resend id cf9eca5c-…, last_event delivered
    from ...................... Brian's Masonry Website <forms@brandingcentres.com>
    reply_to .................. the visitor's address
    client MX / TXT / DMARC ... unchanged: 0 MX, 0 apex TXT, 1 DMARC — identical
                                to the pre-work baseline

The one test message was addressed to Paolo@tboxstudio.com via a temporary
`CONTACT_TO` secret, which has since been deleted so the code default (the
client's inbox) applies. **Delivery to briansmasonry@ymail.com has therefore
not been proven** — Yahoo's spam filtering and Brian's reply behaviour are
still untested, and that is what gate 11's SEE step asks for.


## Staging must not be indexed

`public/_headers` sets `X-Robots-Tag: noindex, nofollow`, scoped to
`https://staging.briansmasonry.net/*`.

Two things make that scoping load-bearing. Every page's canonical points at
`https://briansmasonry.net/`, so an indexed preview would compete with the
client's live site. And at the domain cutover the real domain is attached to
**this same Worker** — an unscoped `/*` rule would follow it into production and
quietly deindex the business.

It lives in `public/` so it survives every deploy. The build before this one
served the header from a `_headers` file that existed only inside the build
output and never in git, so the first redeploy from a clean checkout silently
dropped it and left the preview indexable. Check the header after any deploy:

    curl -sD - -o /dev/null https://staging.briansmasonry.net/ | grep -i x-robots-tag

Cloudflare applies `_headers` only to static asset responses — `/api/contact` is
the Worker script and sets its own.
