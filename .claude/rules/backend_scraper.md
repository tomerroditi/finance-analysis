---
paths:
  - "scraper/**/*.py"
  - "backend/scraper/**/*.py"
  - "backend/services/scraping_service.py"
---

# Scraper Framework — Pure-Python Provider Scrapers

Two packages, one name. Keep them straight:

| Package | Role |
|---------|------|
| `scraper/` (repo root) | The framework: base classes, 20 providers, models, exceptions. No backend imports. |
| `backend/scraper/` | Just `adapter.py` — bridges the async framework into the sync FastAPI pipeline: scrape lifecycle, 2FA, timeout, history row. |
| `backend/services/scrape_ingestion.py` | What happens to a successful result: rows → dedup keys → save → auto-tag → bank-balance rebalance. `InsuranceIngestion` adds the policy claim before the rows and the metadata / clearing-house / loan / KH-investment sync after. Pick one with `ingestion_for(service, ...)`. |

```
ScrapingService -> ScraperAdapter (async->sync, OTP) -> BaseScraper subclass
                                                        |
                                       Playwright / httpx -> provider site
          ScrapingResult -> ScrapeIngestion (DataFrame, tag, rebalance) -> TransactionsRepository -> SQLite
```

**Building a new provider?** Use the `scraper-development` skill — it drives
read-only browser exploration of the live site, then generates the class. This
file is the framework reference, not the authoring guide.

## Import caveat (bites every time)

`backend/scraper/` shadows the root `scraper/` package. Backend code must
resolve the root package through `_import_scraper_module()` in `adapter.py` —
never a bare `import scraper`. Test dirs use a `test_scraper/` prefix so pytest
doesn't collide on the name.

## Base classes (`scraper/base/`)

- **`BaseScraper`** — abstract lifecycle. `scrape()` runs
  `initialize -> login -> fetch_data -> terminate`, emitting progress
  (`"initializing"`, `"logging in"`, `"fetching data"`, `"done"`) and converting
  every phase failure into a `ScrapingResult` via `_phase_failure`. Subclasses
  implement the four phase methods, never `scrape()` itself.
- **`BrowserScraper`** — Playwright lifecycle + form login. Provides
  `get_login_options()`, `navigate_to()`, and `fetch_get`/`fetch_post` that run
  inside the page context (so they carry the session cookies).
- **`ApiScraper`** — httpx client, no browser. Use when login and data both
  work over plain HTTP.

**Waiting for a page a click leads to: `navigate_after(page_or_frame, click)`**
(`scraper/utils/navigation.py`), which listens for the navigation from before
the click and answers False when none came. `wait_for_load_state()` after a
click returns at once — the page being left is already loaded — and the next
read comes from the old page; that lost Beinleumi's later result pages and
failed correct logins. A form login without a `post_action` waits this way by
itself; one that navigates *and* has a `post_action` sets
`submit_navigates=True`. Give a provider that answers a wrong password in place
a `login_refused` check, or that answer takes the full 30 s.

**Cleanup is capped at 15 s** (`TERMINATE_TIMEOUT_SECONDS`). It runs after the
scrape's own 5-minute limit has stopped counting, so a browser that never
closed used to keep the account locked until a restart.

**Phase failures name the exception class.** `_phase_failure` formats
`"<phase> failed: <detail>"` with the exception type included — a bare `str(e)`
on an argument-less exception recorded an empty message and hid the phase.
Don't "simplify" that back.

## Models (`scraper/models/`)

`Transaction`, `InstallmentInfo`, `AccountResult`, `ScrapingResult`,
`LoginResult`, `ProviderConfig`. `PROVIDER_CONFIGS` in `credentials.py` is the
registry — 20 entries, and a provider that isn't there doesn't exist as far as
the app is concerned.

## What a provider owes its caller

A scrape that reports success moves the account's watermark, so whatever it
silently left out is not asked for again. Hence:

- **A read that fails raises.** Card months go through `fetch_get_with_retry`
  (two retries after a pause, then a typed error); only a well-formed reply
  saying "nothing here" is an empty month. A transactions table is read with
  `eval_on_selector_all`, never `page_eval_all`, which turns an error into `[]`.
- **Month-keyed providers (Isracard/Amex, Max, Cal) keep charges from the first
  day of the first fetched month**, not from the start date: the month was
  fetched whole, and a charge that posted late is dated before the start date.
- **An idle card is still an account.** Max and Isracard/Amex return a card
  without charges with no transactions, so a quiet month is not mistaken for
  `NO_ACCOUNTS`.
- **Pending charges may fail on their own.** A provider that could read
  everything but those sets `self.extras["pending_incomplete"] = True` and
  carries on (Cal, Mizrahi); ingestion then leaves the stored pending rows
  alone instead of taking them for settled ones.
- **Amounts are parsed with `to_amount` / `parse_amount`**, which always answer
  a float and know the thousands separator, `₪` and bidi marks.
- **`charged_currency` other than shekels is only logged** (adapter,
  `_warn_about_foreign_charges`): the amount is stored as it came.

## Errors (`scraper/exceptions.py`)

All inherit `ScraperError` and carry an `ErrorType` matching the upstream
`israeli-bank-scrapers` vocabulary (`INVALID_PASSWORD`, `CHANGE_PASSWORD`,
`ACCOUNT_BLOCKED`, `TWO_FACTOR_RETRIEVER_MISSING`, `INVALID_OTP`, `TIMEOUT`,
`AUTOMATION_BLOCKED`, `GENERIC`, `GENERAL_ERROR`): `CredentialsError`,
`InvalidOtpError` (the bank rejected the typed code), `TimeoutError`,
`AutomationBlockedError`, `BrowserNotFoundError`.

## 2FA / OTP

`ScraperAdapter` owns the whole dance. The scraper parks in
`on_otp_request`; the adapter awaits an `asyncio.Event` that a **synchronous**
route sets from a threadpool via `set_otp_code()` — hence the captured event
loop and `call_soon_threadsafe`. Cancel by passing the `OTP_CANCEL_SENTINEL`,
which must stay in sync with `scraper.base.base_scraper`.

The live-adapter registry looks redundant and isn't: it is keyed so a second
launch for a 2FA provider doesn't fire a second `/otp/prepare` and a duplicate
SMS.

**OneZero's login has three tokens; only the `idToken` is worth saving.**
- `otpToken` (`/otp/verify`): one login, expires within the hour. It used to be
  saved as `otpLongTermToken`, so every later sync failed with HTTP 500
  `ErrorInvalidToken`. `CredentialsRepository` deletes any that are left.
- `idToken` (`/getIdToken`): claims about ten years. With the password it opens
  a session through `/sessions/token` alone, with no SMS. It lives in the
  keyring as `idToken`, saved by `ScraperAdapter._save_id_token`.
- `accessToken` (`/sessions/token`): one hour, held in memory only.

Others report that the bank revokes the `idToken` when a new one is issued, and
when the user logs in to the OneZero phone app
(eshaham/israeli-bank-scrapers#1209, sergienko4/israeli-bank-scrapers#576 and
#580). It works the other way too: a sync's login signs the user out of the phone
app (seen by the owner 2026-12-25; whether one that reuses the `idToken` does is
not known). So a refused one (400/401/403, `ErrorIdTokenRevoke`,
`ErrorInvalidToken`) falls back to the SMS once; a network failure, another
server error or a bot-protection page fails the scrape without sending a code.
The token is deleted when the account's login fields change, or it would go on
opening the old login.

**OneZero's balance comes from its own query** (`GetAccountBalance`), and from
the latest movement's `runningBalance` only when that query fails. With neither
it is `None` (unknown), never 0. A log line says when the two disagree.

## Accounts that don't save their whole login

`credentials.storage_mode` (`CredentialStorage`: `all`, `no_password`,
`nothing`; NULL reads as `all`) is the user's choice per account.
`CredentialsRepository.save_credentials` is the one place that enforces it: a
field the mode excludes is never written, and a keyring entry left from an
earlier mode is deleted. Any new write of a login detail goes through it.

- `fields_to_ask(provider, mode)` (`credentials_service.py`) says what has to
  be typed; the accounts list carries it as `ask_at_sync`, and
  `POST /scraping/start` takes the values as `credentials`.
  `add_typed_credentials` accepts only fields the account does not save and
  refuses a missing required one (400).
- Typed values live in the adapter for that run and nowhere else. A 2FA resend
  relaunches with the adapter's own copy, since they can't be re-read.
- OneZero's `idToken` is kept in `no_password` (it is useless without the
  password) and never in `nothing`, which means an SMS every sync.
- Such an account has no `next_run`: nobody is there to type.
- In the frontend every sync goes through `useScraping.startScraper`, which
  reads the accounts list afresh and queues the account in
  `credentialPromptStore` for `CredentialPrompt` (mounted in `Layout`) when
  there is something to ask. Never call `scrapingApi.start` from elsewhere.

## Demo mode

`adapter.py` redirects to dummy scrapers when `AppConfig().is_demo_mode` and the
provider name lacks `test_`. Demo mode never touches a real site.

## Single-flight per account

`_active_scrapers` (in `adapter.py`, keyed by
`scraper_registry_key(demo, service, provider, account)`) makes
`start_scraping_single` a no-op for an account that is already scraping — it
returns the running `process_id` instead of opening a second history row,
building a second adapter, or firing a second OTP SMS.

Two ordering rules keep that guarantee, both enforced in
`scraping_service._launch_lock`:

- **Take the lock.** `start_scraping_single` is a *synchronous* route handler,
  so FastAPI runs it in a threadpool worker and two requests for one account
  run on two real OS threads. Reasoning about `await` points does not apply.
  The registry re-check, the history insert, the registration and the launch
  all sit inside the lock; the slow preparation (keyring reads, start-date
  lookup) stays outside it so one account's launch never queues behind
  another's keyring round trip.
- **Register before launching.** `run()` executes on the scraper loop's own
  thread and pops both registries *by identity* in its `finally`. Launch
  first and a scrape that fails immediately reaches that cleanup before the
  key exists: the pop no-ops, the finished adapter gets registered afterwards,
  and the account stays locked until the process restarts. If the launch
  itself raises there is no `run()` to clean up, so the start path undoes its
  own registration and closes out the history row.

Disconnecting an account aborts its scrape first (`abort_account_scrape`),
waiting out a save already under way, or the scrape would write the rows and
the credential back after the delete. An abort that arrives once the scrape has
finished leaves its recorded outcome alone.

## Limits

5-minute timeout per run, no automatic retry, no daily cap — a user can
re-scrape an account as often as they like (the OTP prepare limiter is the
only throttle). History in `scraping_history` (`success` / `failed` /
`canceled`); the latest `success` row is the watermark the next window
starts 7 days before, reaching further back to the account's oldest pending
charge (90 days at most). There is no period to pick: an account never scraped
before asks for two years (`FIRST_SCRAPE_REACH_BACK`), or one year once two such
scrapes failed for a reason other than the login. Most providers clamp that to
the history their site serves: Leumi, Max and OneZero allow the full two years,
Visa Cal 18 months, Yahav 3 months, most others one year. Behatsdaa passes the
request through unclamped.
(`ScrapingService._get_scraper_start_date` holds all of it.)

## CLI

```bash
python -m scraper --list                      # all providers
python -m scraper <provider> --show-browser   # run one with a visible browser
```
