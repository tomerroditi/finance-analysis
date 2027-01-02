## v2.51.3 (2027-01-02)

### Fix

- **deps**: clear the open security alerts and land the pending bumps (#615)

## v2.51.2 (2027-01-02)

### Fix

- **scraper**: ask OneZero for its balance and warn before its certificate expires (#612)

## v2.51.1 (2027-01-02)

### Fix

- **scraper**: stop saving OneZero's login token (#613)

## v2.51.0 (2026-12-26)

### Feat

- **budget**: let an edited future month follow the previous month again (#605)

## v2.50.0 (2026-12-26)

### Feat

- **navigation**: remove the data flow page from Setup (#603)

## v2.49.0 (2026-12-26)

### Feat

- **recurring**: move row actions into a menu and stop rows overflowing (#604)

## v2.48.0 (2026-12-26)

### Feat

- **recurring**: find missing charges, follow price changes and track paybacks (#601)

## v2.47.0 (2026-12-26)

### Feat

- **budget**: future months follow the previous month until edited (#602)

## v2.46.0 (2026-12-26)

### Feat

- **data-sources**: one default sync schedule with per-account overrides (#600)

## v2.45.0 (2026-12-26)

### Feat

- **refunds**: edit, reopen or remove a refund closed as not refunded (#599)

## v2.44.0 (2026-12-26)

### Feat

- **nav**: order Spending pages as budget, refunds, transactions, categories (#598)

## v2.43.0 (2026-12-26)

### Feat

- **budget**: search the transactions listed in a budget card (#597)

## v2.42.0 (2026-12-26)

### Feat

- **data-sources**: let a credit card be marked as canceled (#594)

## v2.41.1 (2026-12-26)

### Perf

- **ci**: halve the PR gate and keep open menus beside their button (#591)

## v2.41.0 (2026-12-26)

### Feat

- **cards**: link each card purchase to the bank charge that paid it (#590)

## v2.40.0 (2026-12-26)

### Feat

- **settings**: organise the Settings page into tabs (#592)

## v2.39.1 (2026-12-26)

### Perf

- **demo**: deploy the demo at most once a day (#595)

## v2.39.0 (2026-12-26)

### Feat

- **tagging**: declutter the auto-tagging rules list and editor (#593)

## v2.38.1 (2026-12-25)

### Fix

- **prod**: keep a stalled build from stopping updates and health restarts (#589)

## v2.38.0 (2026-12-25)

### Feat

- import transactions from CSV/XLSX files (#110)

## v2.37.0 (2026-12-25)

### Feat

- **dashboard**: count money as net cost or as cash flow (#397)

## v2.36.1 (2026-12-25)

### Fix

- **scraper**: save OneZero's ID token so a sync can skip the SMS code (#583)

## v2.36.0 (2026-12-25)

### Feat

- **budget**: break the monthly "Other Expenses" row down by category (#425)

## v2.35.1 (2026-12-25)

### Fix

- **deps**: bump the frontend-minor-patch group across 1 directory with 18 updates (#582)

## v2.35.0 (2026-12-25)

### Feat

- **refunds**: give refunds a page of their own (#507)

## v2.34.6 (2026-12-25)

### Fix

- **deps**: bump the backend-minor-patch group across 1 directory with 21 updates (#489)
- **fire**: read a blank portfolio fee as no fee, as the reference does (#477)

## v2.34.5 (2026-12-25)

### Fix

- **demo**: never show a half-built demo database during a reset (#588)

## v2.34.4 (2026-12-25)

### Fix

- **retirement**: credit advice that makes a chosen retirement age work (#586)

## v2.34.3 (2026-12-25)

### Fix

- **uninstall**: remove the demo mode passwords too (#585)
- **insurance**: show unreported pension amounts as unknown instead of zero (#584)
- **frontend**: refresh a screen opened while a write's first reads are out (#587)

## v2.34.2 (2026-12-25)

### Fix

- **deps**: bump lucide-react from 0.562.0 to 1.94.0 in /frontend (#487)

## v2.34.1 (2026-12-25)

### Fix

- **deps**: bump vite-plugin-pwa from 1.3.0 to 2.0.0 in /frontend (#488)
- **deps**: bump cryptography from 50.0.0 to 51.0.1 (#490)

## v2.34.0 (2026-12-25)

### Feat

- **data-sources**: choose what login details an account saves (#559)

## v2.33.7 (2026-12-25)

### Refactor

- **frontend**: keep one copy of repeated sums, merges and listeners (#579)

## v2.33.6 (2026-12-25)

### Refactor

- **frontend**: share the empty-page, card grid and loan dialog blocks (#578)
- **frontend**: use one copy of the error, icon and month helpers (#576)
- **frontend**: remove props, exports and store fields nothing uses (#574)
- **budget**: drop the unused bars sparkline and per-rule trend maps (#571)

## v2.33.5 (2026-12-25)

### Fix

- **ui**: readable colours, aligned transactions table, one days-left count (#504)

## v2.33.4 (2026-12-25)

### Refactor

- **services**: remove unused methods and pass-through wrappers (#566)
- **scraper**: remove options, helpers and aliases nothing uses (#569)
- **services**: drop repeated blocks and unused parameters behind the figures (#570)
- **repositories**: share the database code investments, loans and rules repeat (#565)

## v2.33.3 (2026-12-25)

### Fix

- **dashboard**: keep quick legend clicks, long periods and old dates honest (#556)
- **frontend**: say when a page's read failed instead of "nothing here" (#551)
- **budget**: say when a budget read failed instead of showing no budget (#536)

### Refactor

- **backend**: remove constants and re-exports nothing uses (#564)

## v2.33.2 (2026-12-25)

### Fix

- **budget**: make the overview, project and goal-link figures add up (#553)
- **dashboard**: say when a card's read failed instead of showing nothing (#548)

## v2.33.1 (2026-12-25)

### Fix

- **frontend**: correct provider names, rounded amounts, light-theme colours and a stale toast (#552)
- **frontend**: say when a sync could not start or stop, and send a new category once (#550)
- **frontend**: make the rule editor preview, new category and rule buttons behave (#549)
- **frontend**: keep what was typed or ticked when a dialog answers late (#544)

## v2.33.0 (2026-12-25)

### Feat

- **ui**: name the actions on investment, loan and account cards (#555)

## v2.32.8 (2026-12-25)

### Fix

- **tagging**: put a month-end card purchase on the right monthly bill (#547)
- **demo**: bring an old demo database fully up to date, and reset it while it is in use (#538)
- **tagging-rules**: skip a stored rule that names no condition instead of matching everything (#542)
- **transactions**: count split parts stored under the old service name (#540)
- **liabilities**: close a pension loan repaid early on the day it was seen repaid (#543)
- **savings-goals**: refuse closing a closed goal, and keep a future start out of free cash (#537)
- **investments**: let a liquidity date or fee be cleared, and scope balance edits to their investment (#530)
- **savings-goals**: keep goals' money when an upgrade skips several versions (#535)
- **dev**: make the developer scripts and scraper CLI do what they document (#539)
- **launcher**: wait out a slow first start, and probe prod where it listens (#541)
- **insurance**: fail a HaPhoenix sync when a policy page does not load (#534)

## v2.32.7 (2026-12-25)

### Fix

- **scraper**: report a Hapoalim login the bank blocked as a block (#533)
- **insurance**: keep an unknown pension or loan balance from reading as zero (#531)
- **scraper**: fail a Beinleumi-group sync whose page never loaded (#529)
- **scraper**: fail a Leumi sync that could not read the account (#528)

## v2.32.6 (2026-12-25)

### Fix

- **deps**: update axios and es-toolkit to clear security warnings (#527)

## v2.32.5 (2026-12-25)

### Fix

- **frontend**: place dropdown panels before they are first drawn (#526)

## v2.32.4 (2026-12-25)

### Fix

- **frontend**: line up table numbers, set Delete apart, give empty states a button (#525)

## v2.32.3 (2026-12-25)

### Fix

- **security**: close the open code-scanning and dependency warnings (#492)

## v2.32.2 (2026-12-25)

### Fix

- **frontend**: make dialogs animate, colours resolve and labels work (#522)

### Perf

- **api**: answer unchanged reads with an empty 304 (#520)

## v2.32.1 (2026-12-25)

### Perf

- **demo**: stop deploying versions of the demo nobody opens (#524)

## v2.32.0 (2026-12-25)

### Feat

- **liabilities**: add a loan's missing payments by hand or from its plan (#523)
- **insurance**: close an emptied study fund's investment (#521)

### Perf

- **recurring**: rule merchants out without a pandas object each (#519)
- **budget**: claim transactions once per category, tag and month (#515)

## v2.31.3 (2026-12-25)

### Fix

- **liabilities**: show the balance the fund reports for a pension loan (#518)
- **insurance**: drop an emptied pension or study fund to zero (#516)
- **budget**: list partly returned refunds with the pending ones (#517)

## v2.31.2 (2026-12-25)

### Refactor

- **frontend**: import date-fns functions directly (#513)

## v2.31.1 (2026-12-24)

### Fix

- **budget**: lead the overview with what is left today, without a pace projection (#506)

## v2.31.0 (2026-12-24)

### Feat

- **transactions**: add a back-to-top button to long transaction lists (#505)

## v2.30.0 (2026-12-23)

### Feat

- **pension**: make the pension savings page easy to read (#502)

## v2.29.0 (2026-12-23)

### Feat

- **dashboard**: handle every Needs you row without leaving the dashboard (#500)

## v2.28.0 (2026-12-23)

### Feat

- **wealth**: show the summary figures two by two on phones (#496)

## v2.27.0 (2026-12-23)

### Feat

- **rates**: let existing loans and bank deposits follow prime (#499)

## v2.26.0 (2026-12-23)

### Feat

- **navigation**: show what the Setup count is asking for (#497)

## v2.25.0 (2026-12-23)

### Feat

- **liabilities**: fuller page, automatic pay-off and current prime rate (#498)

## v2.24.0 (2026-12-22)

### Feat

- **dashboard**: scroll the page from the sides of the transactions list on phones (#495)

## v2.23.0 (2026-12-22)

### Feat

- **dashboard**: clearer budget card overview that fits phone screens (#494)

## v2.22.0 (2026-12-22)

### Feat

- **dashboard**: search the recent transactions card (#493)

## v2.21.1 (2026-12-22)

### Fix

- correct figures, missed charges and misleading screens found in a full review (#482)

## v2.21.0 (2026-12-22)

### Feat

- **fire**: settle tax once a year, as the reference calculator now does (#483)

## v2.20.0 (2026-12-22)

### Feat

- **dashboard**: net worth growth with goals marked, and a simpler goals card (#480)

## v2.19.0 (2026-12-21)

### Feat

- **nav**: land where you were after Back, Forward and a refresh (#479)

## v2.18.2 (2026-12-21)

### Fix

- **dashboard**: drop the trend badge from the Income & Expenses KPI cards (#478)

## v2.18.1 (2026-12-19)

### Fix

- **nav**: move phone tab-bar count badges off the icons (#476)

## v2.18.0 (2026-12-19)

### Feat

- **forms**: number boxes keep what was typed; split parts can fill the leftover (#475)

### Fix

- **keyring**: store long secrets across several entries (#474)

## v2.17.2 (2026-12-19)

### Fix

- **notifications**: sign pushes so they reach the browser (#473)

## v2.17.1 (2026-12-19)

### Fix

- **scraper**: report a bot-protection page as AUTOMATION_BLOCKED (#472)

## v2.17.0 (2026-12-19)

### Feat

- **transactions**: split dialog takes plain positive amounts (#471)

## v2.16.1 (2026-12-19)

### Fix

- **prod**: let windows_autostart.ps1 find its checkout without -RepoRoot (#468)

## v2.16.0 (2026-12-19)

### Feat

- **prod**: start the prod server at Windows boot, with nobody signed in (#467)

## v2.15.0 (2026-12-18)

### Feat

- **scraping**: per-account automatic sync with push-notification code prompts (#466)

## v2.14.0 (2026-12-05)

### Feat

- **dashboard**: add a Net KPI card to the Income & Expenses card (#464)

## v2.13.2 (2026-12-03)

### Fix

- **wealth**: draw the net-worth chart on phones (#463)

## v2.13.1 (2026-12-03)

### Fix

- **refunds**: make the leftover dismiss action read as a button (#461)

## v2.13.0 (2026-12-03)

### Feat

- **transactions**: add a short note to any transaction (#460)

## v2.12.0 (2026-12-02)

### Feat

- **refunds**: dismiss leftover refund money that is not a refund (#458)

## v2.11.0 (2026-12-02)

### Feat

- **refunds**: rework the Refunds view into a to-do list with one-click matching (#457)

## v2.10.6 (2026-12-02)

### Fix

- **navigation**: make the back button walk the app on Android and desktop (#456)

## v2.10.5 (2026-12-02)

### Fix

- **transactions**: make the review queue's Back and Skip look pressable (#455)

## v2.10.4 (2026-12-01)

### Fix

- **recurring**: always list ended charges still awaiting a verdict (#453)

## v2.10.3 (2026-12-01)

### Fix

- **transactions**: start 'always tag this merchant' unticked on every row (#454)

## v2.10.2 (2026-12-01)

### Fix

- **budget**: readable month on phones; a past month is closed only once synced (#452)

## v2.10.1 (2026-12-01)

### Fix

- **bootstrap**: upgrade pip through python -m pip so Windows can sync deps (#451)

## v2.10.0 (2026-12-01)

### Feat

- **transactions**: editable match text and conflict handling for the review queue's rule (#450)

## v2.9.0 (2026-12-01)

### Feat

- **ux**: row actions menu, Settings as a page, and a Wealth overview (#449)

## v2.8.0 (2026-12-01)

### Feat

- **ux**: task-based navigation, a Needs-you inbox, tagging review queue and command palette (#448)

## v2.7.1 (2026-12-01)

### Fix

- **ui**: use desktop space on budget, dashboard recurring and liabilities (#446)

## v2.7.0 (2026-12-01)

### Feat

- **budget**: redesign the Overview tab around one answer, with every row a way in (#445)

## v2.6.0 (2026-11-30)

### Feat

- **budget**: editable total budget and a cleaner monthly budget page (#444)

## v2.5.3 (2026-11-28)

### Fix

- **scraper**: take OneZero's balance from the truly latest movement (#443)

## v2.5.2 (2026-11-28)

### Fix

- **tagging-rules**: add a sign toggle to amount inputs for keypads without a minus key (#442)

## v2.5.1 (2026-11-28)

### Fix

- **scraper**: pass Cloudflare TLS fingerprint check for OneZero (#441)

## v2.5.0 (2026-10-28)

### Feat

- **frontend**: instant feedback for every write, spinners for the ones that wait, no silent failures (#432)

## v2.4.2 (2026-10-27)

### Fix

- **budget**: keep a retagged row in place in the budget lists (#431)

## v2.4.1 (2026-10-27)

### Fix

- **dashboard**: open the source picker across the card with full labels (#430)

## v2.4.0 (2026-10-27)

### Feat

- **dashboard**: show a day's spend when pressing it in the spending calendar (#429)

## v2.3.1 (2026-10-26)

### Perf

- instant retags, viewed-month-first loading, and app-wide request optimizations (#427)

## v2.3.0 (2026-10-26)

### Feat

- **budget**: list budget transactions with the dashboard feed (#426)

## v2.2.1 (2026-10-26)

### Fix

- **frontend**: show a loading spinner instead of empty states while data loads (#424)

## v2.2.0 (2026-10-24)

### Feat

- **dashboard**: filter recent transactions by source (#423)

## v2.1.10 (2026-10-24)

### Fix

- **tagging**: add a description the rule only tests behind other conditions (#422)

## v2.1.9 (2026-10-24)

### Refactor

- scrape ingestion module out of the scraper adapter (#421)

## v2.1.8 (2026-10-24)

### Refactor

- one running-month module behind forecast, budget and insights (#420)

## v2.1.7 (2026-10-24)

### Refactor

- **savings-goals**: share claim rules and fix yearly savings for income-link goals (#419)

## v2.1.6 (2026-10-24)

### Refactor

- **insights**: split InsightsService into one module per rule (#418)

## v2.1.5 (2026-10-23)

### Refactor

- **transactions**: introduce TxRef transaction identity (#417)

## v2.1.4 (2026-10-23)

### Fix

- **categories**: keep savings-goal rules in step with category and tag changes (#416)

## v2.1.3 (2026-10-23)

### Fix

- **categories**: keep investments and liabilities linked through tag changes (#415)

## v2.1.2 (2026-10-23)

### Refactor

- **transactions**: route write after-effects through one tracker (#414)

## v2.1.1 (2026-10-23)

### Refactor

- **budget**: one rule store validates every budget-rule write by its kind (#413)

## v2.1.0 (2026-10-23)

### Feat

- **dashboard**: explain the refund modes behind an info popover (#412)

## v2.0.1 (2026-10-20)

### Refactor

- **investments**: derive the closing zero instead of storing it (#411)

## v2.0.0 (2026-10-18)

### BREAKING CHANGE

- the Sankey diagram feature and its analytics endpoint are removed.

### Feat

- **budget**: one claim ledger, refunds that follow their purchase, split parts that keep their parent (#406)

## v1.108.4 (2026-10-18)

### Fix

- **analytics**: move the remaining analytics onto the transaction views (#405)

## v1.108.3 (2026-10-17)

### Fix

- forget caches on backup restore, read analytics through one transaction view (#404)

## v1.108.2 (2026-10-17)

### Fix

- **tooltip**: stop closed and RTL help panels widening the page on phones (#402)

## v1.108.1 (2026-10-13)

### Fix

- **fire**: skip paid-up loans, explain managed track, readable results (#399)

## v1.108.0 (2026-10-12)

### Feat

- **fire**: explain every plan field, and match the reference's form (#398)

## v1.107.3 (2026-10-11)

### Perf

- **fire**: solve the plan once, skip the card's advice, and cache answers (#396)

## v1.107.2 (2026-10-11)

### Fix

- **insights**: make undo restore the card at once and walk back every dismissal (#394)

## v1.107.1 (2026-10-11)

### Refactor

- **retirement**: remove the old retirement API and its real-terms model

## v1.107.0 (2026-10-11)

### Feat

- **fire**: run the user's plan on tracked data, replacing the old retirement page and card (#388)

## v1.106.0 (2026-10-11)

### Feat

- **fire**: monthly canary that re-asks the live reference (#386)

### Fix

- **budget**: rename "Still committed" to "Fixed, committed" (#393)

## v1.105.0 (2026-10-11)

### Feat

- **fire**: add a reverse-engineered early-retirement calculator (#263)

## v1.104.0 (2026-10-10)

### Feat

- **bank-balances**: take the balance the bank reports on every scrape (#392)

## v1.103.2 (2026-10-10)

### Fix

- **savings-goals**: count yearly savings the way Income & Expenses does (#391)

## v1.103.1 (2026-10-10)

### Fix

- **dashboard**: show credited categories in the expense breakdown (#390)

## v1.103.0 (2026-10-10)

### Feat

- **savings-goals**: show what a spending goal saved and what is left to spend (#389)

## v1.102.0 (2026-10-09)

### Feat

- **savings-goals**: goals hold what you put in, free cash is what they don't (#387)
- **categories**: sort auto-tagging rules alphabetically by name (#384)

### Fix

- **budget**: wrap project actions on mobile and end closed projects' trend at their last charge (#385)

## v1.101.0 (2026-10-09)

### Feat

- **savings-goals**: this year's savings against a yearly target (#383)

## v1.100.0 (2026-10-09)

### Feat

- **savings-goals**: goals are cash earmarks only - investment goals removed (#382)

## v1.99.0 (2026-10-09)

### Feat

- **dashboard**: draw debt payments as monthly bars with an outstanding-debt line (#381)

## v1.98.2 (2026-10-09)

### Fix

- **dashboard**: put "View All" beside the recent transactions title and point arrows the reading way in RTL (#380)

## v1.98.1 (2026-10-09)

### Fix

- **dashboard**: keep recurring rows to two lines with icon status chips (#379)

## v1.98.0 (2026-10-09)

### Feat

- **transactions**: add a "Without Rule" filter to the recent transactions card and the transactions page (#378)

## v1.97.0 (2026-10-09)

### Feat

- **tagging**: lead with and mark the branch "Add to Rule" adds (#377)

## v1.96.1 (2026-10-09)

### Fix

- **goals-chart**: keep the history controls on one row and its tooltip off the legend (#376)

## v1.96.0 (2026-10-09)

### Feat

- **goals-chart**: monthly / cumulative toggle on the month-by-month history (#375)

## v1.95.6 (2026-10-09)

### Fix

- **savings-goals**: balanced books - target-month turns, full free-cash waterfall, faithful replay, chart stacking, property-tested (#374)

## v1.95.5 (2026-10-08)

### Fix

- **savings-goals**: show negative free cash instead of flooring it at zero (#373)

## v1.95.4 (2026-10-08)

### Fix

- **savings-goals**: editing a goal's start date, target, cap or rules restates its history (#372)

## v1.95.3 (2026-10-08)

### Fix

- **savings-goals**: every investment goal takes its waterfall turn; an income goal takes free cash only for what its income never covers (#370)

## v1.95.2 (2026-10-08)

### Fix

- **savings-goals**: income-source goals take their waterfall turn and hold their income; past-due goals stop asking for X/mo for 0 mo (#369)

## v1.95.1 (2026-10-08)

### Fix

- **ui**: keyboard-safe search boxes — dropdowns no longer jump, and it's now a code standard (#368)

## v1.95.0 (2026-10-08)

### Feat

- **savings-goals**: investment goals can name the income that pays for them; switch a goal between cash and investing (#367)

## v1.94.3 (2026-10-08)

### Fix

- **savings-goals**: an income-funded goal's progress is what it received, with unrepaid bills reported as owed (#366)

## v1.94.2 (2026-09-27)

### Fix

- **savings-goals**: income-funded goals chart their income and take no free-cash claim; negative bars stack below zero (#364)

## v1.94.1 (2026-09-26)

### Fix

- **savings-goals**: a goal with its own income holds exactly that income (#363)

## v1.94.0 (2026-09-26)

### Feat

- **savings-goals**: goals with their own income borrow until it lands; fix the chart axis; simpler investment goals (#362)

## v1.93.0 (2026-09-26)

### Feat

- **savings-goals**: investment goals filled by the net money invested, replacing investment backing (#361)

## v1.92.0 (2026-09-26)

### Feat

- **savings-goals**: reorder restates history itself, with an instant, recalculating card (#360)

## v1.91.2 (2026-09-26)

### Fix

- **savings-goals**: drop the lifetime "taken back" line from the goal card (#359)

## v1.91.1 (2026-09-26)

### Fix

- **savings-goals**: stop clawing incoming contributions back out of their goal (#358)

## v1.91.0 (2026-09-26)

### Feat

- **savings-goals**: pay for a project, yearly envelope or any category/tags from a goal with one link (#357)

## v1.90.0 (2026-09-26)

### Feat

- **insurances**: redesign the KPI cards and rename the page to Pension Savings (#356)
- **insurances,retirement,liabilities**: use the clearing house's forecasts, cover, policy details and loans (#355)

## v1.89.0 (2026-09-23)

### Feat

- **scraper**: keep the clearing house's retirement forecasts, cover totals and policy extras (#354)

## v1.88.0 (2026-09-23)

### Feat

- **scraper**: add the Pension Clearing House (Mislaka) and retire HaPhoenix into it (#353)

## v1.87.0 (2026-09-23)

### Feat

- **dashboard**: scrollable net-worth change chips with 10Y and 9M periods (#352)

## v1.86.3 (2026-09-23)

### Refactor

- **backend**: tidy and restructure the backend — ruff gate, layering, modules, dead code (#351)

## v1.86.2 (2026-09-23)

### Fix

- **security**: harden tailnet trust, prod deploys and the Vercel demo (#348)

## v1.86.1 (2026-09-23)

### Perf

- **e2e**: balance CI shards by duration and run them on the production build (#349)

## v1.86.0 (2026-09-22)

### Feat

- **dashboard**: project income from recurring streams, not averages (#345)

## v1.85.1 (2026-09-22)

### Fix

- **settings**: drag dashboard cards only by the grip handle (#346)

## v1.85.0 (2026-09-22)

### Feat

- **dashboard**: all-time scope, per-series filter, and one definition of "expenses" (#344)

## v1.84.0 (2026-09-22)

### Feat

- **dashboard**: collapsible goals history, a stacked free-cash pool, and a scroll-cap rule (#340)

## v1.83.3 (2026-09-21)

### Fix

- **investments**: say "Not available" where a month has no balance reading (#341)

## v1.83.2 (2026-09-21)

### Fix

- **investments**: count withdrawals as returned in portfolio ROI (#338)

## v1.83.1 (2026-09-21)

### Fix

- **investments**: stop Keren Hishtalmut pre-window capital reading as profit (#337)

## v1.83.0 (2026-09-21)

### Feat

- **data-sources**: scrape a picked subset, and fit the toolbar on one row (#335)

## v1.82.2 (2026-09-21)

### Fix

- **investments**: stop KPI amounts and info tooltips overflowing (#334)

## v1.82.1 (2026-09-21)

### Fix

- **dashboard**: stop the outgoing date showing above the pinned one (#336)

## v1.82.0 (2026-09-21)

### Feat

- **dashboard**: remove the Categories card (#331)

## v1.81.1 (2026-09-21)

### Perf

- **prod**: cut minutes off the path from a merge to the reload toast (#333)

## v1.81.0 (2026-09-21)

### Feat

- **dashboard**: monthly/yearly scope toggle on the Income & Expenses card (#332)

### Fix

- **dashboard**: pin recent-transactions date headers without a gap (#330)

## v1.80.0 (2026-09-21)

### Feat

- **savings-goals**: take over the free cash that predates a goal as its opening balance (#329)

## v1.79.0 (2026-09-21)

### Feat

- **dashboard**: savings-goals card — the goal name, a month-by-month history, and default-visible (#327)

## v1.78.0 (2026-09-21)

### Feat

- **dashboard**: act on a yearly envelope from its row in the budget card (#326)

## v1.77.0 (2026-09-21)

### Feat

- **budget**: step the sparkline's budget line with each month's limit (#328)

## v1.76.4 (2026-09-21)

### Fix

- **budget**: keep the active tab in view and let the project picker fill its row (#325)

## v1.76.3 (2026-09-20)

### Fix

- **dashboard**: stop a ledger bar stranding a pale border at its tip; net refunds in project budgets and insights (#323)

## v1.76.2 (2026-09-20)

### Fix

- **tagging**: grow the rule that owns a tag instead of offering a duplicate (#324)

## v1.76.1 (2026-09-20)

### Fix

- **dashboard**: make the over-scale month meter legible (#322)

## v1.76.0 (2026-09-20)

### Feat

- net refunds against their purchase across months, everywhere it belongs (#319)

## v1.75.0 (2026-09-20)

### Feat

- **dashboard**: full row actions, untagged filter and details in recent transactions (#321)

## v1.74.0 (2026-09-20)

### Feat

- **budget**: envelope transactions, select-all tags, and a smarter project default (#320)

## v1.73.2 (2026-09-20)

### Fix

- **budget**: read the remainder right in Hebrew, and one ₪ per row (#317)

## v1.73.1 (2026-09-20)

### Fix

- **budget**: stop the yearly trend contradicting its own row's status colour (#316)

## v1.73.0 (2026-09-20)

### Feat

- **dashboard**: one line per envelope in the budget card (#315)

## v1.72.1 (2026-09-20)

### Fix

- **ui**: gate a list row's action on its own write, not the whole list (#314)
- **ui**: keep scrollbars inside rounded panels, everywhere (#311)

## v1.72.0 (2026-09-20)

### Feat

- **budget**: let a settled yearly envelope be closed (#313)

## v1.71.3 (2026-09-20)

### Perf

- **recurring**: stop running detection to validate a verdict (#312)

## v1.71.2 (2026-09-20)

### Fix

- **query**: stop a read that predates a write from reverting it, app-wide (#310)

## v1.71.1 (2026-09-20)

### Fix

- **pwa**: stop the service worker serving pre-write bodies for slow reads (#309)

## v1.71.0 (2026-09-20)

### Feat

- **dashboard**: recurring card — instant verdicts, out of beta, recoverable dismissals (#306)

## v1.70.1 (2026-09-20)

### Perf

- **budget**: fetch the budget sparkline in one request instead of twelve (#308)

## v1.70.0 (2026-09-20)

### Feat

- **dashboard**: scroll only the budget tabs, deep-link them, close projects from the card (#305)

## v1.69.3 (2026-09-20)

### Perf

- **dashboard**: cut another 27% off a cold load (#307)

## v1.69.2 (2026-09-20)

### Fix

- **dashboard**: scroll the income breakdown and collapse it by default (#304)

## v1.69.1 (2026-09-20)

### Fix

- **demo**: make the Data Sources page work in Demo Mode and on serverless (#302)

## v1.69.0 (2026-09-20)

### Feat

- **scraping**: keep scraper state app-wide so scrapes survive navigation (#301)

### Fix

- **scraping**: close the single-flight race and register scrapers before launch (#300)

## v1.68.1 (2026-09-20)

### Fix

- **scraper**: report Max's lockout and wrong-details screens instead of timing out (#298)
- **migrations**: repair retirement_goals columns lost to a mistyped table name (#299)

## v1.68.0 (2026-09-20)

### Feat

- **dashboard**: stack mobile KPI cards one per row (#296)

### Perf

- **dashboard**: cut a cold dashboard load from 21s to 7s (#297)

## v1.67.3 (2026-09-19)

### Fix

- **frontend**: stop long category/tag values overflowing the select trigger (#295)
- **logging**: keep app logs alive after startup migrations (#293)

## v1.67.2 (2026-09-19)

### Perf

- **frontend**: lazy-load routes, group vendor chunks, optimise logos (#294)

## v1.67.1 (2026-09-19)

### Fix

- keep the backend reachable under socket pressure on Windows (dev reload loop + prod health restarts) (#292)

## v1.67.0 (2026-09-19)

### Feat

- **prod**: share on the tailnet and auto-update the running server (#291)

## v1.66.3 (2026-09-19)

### Fix

- **scraper**: answer Max's ID-number login challenge (#290)

## v1.66.2 (2026-09-19)

### Fix

- **data-sources**: readable scrape-error tooltip, aborted state, smarter Scrape All, +972 OneZero phone (#289)

## v1.66.1 (2026-09-19)

### Fix

- **scraper**: run scrapers on their own Proactor event loop so browser scrapes work under uvicorn --reload on Windows (#287)

## v1.66.0 (2026-09-19)

### Feat

- **sidebar**: move mobile settings, alerts and data flow to the top bar only (#286)

## v1.65.5 (2026-09-19)

### Fix

- **data-sources**: make the connection modal scroll on short mobile screens (#284)

## v1.65.4 (2026-09-18)

### Fix

- **credentials**: list accounts whose stored details can't be decrypted and flag them for re-entry (#282)

## v1.65.3 (2026-09-18)

### Fix

- **sidebar**: stop footer overlapping the nav on short screens; tighten card spacing to 6px (#281)

## v1.65.2 (2026-09-18)

### Fix

- **dev**: unblock the VS Code Dev Remote launch on Windows (#280)

## v1.65.1 (2026-09-18)

### Fix

- **dev**: run start.sh and the VS Code launch configs on Windows (#279)

## v1.65.0 (2026-09-14)

### Feat

- **insights**: surface only what the budget — and the rest of the dashboard — does not already explain (#277)

## v1.64.0 (2026-09-13)

### Feat

- **recurring**: confirm detected subscriptions, and harden how they are detected (#276)

## v1.63.0 (2026-09-13)

### Feat

- **budget**: close a finished project and drop it from the Overview (#275)

## v1.62.0 (2026-09-11)

### Feat

- **budget**: land on the Overview tab on the page and the card (#274)

## v1.61.4 (2026-09-11)

### Fix

- **savings-goals,investments**: free a deleted goal's earmark and keep a closed investment's zero on its last transaction (#273)

## v1.61.3 (2026-09-11)

### Fix

- **budget**: apportion spend between overlapping monthly rules (#272)

## v1.61.2 (2026-09-11)

### Fix

- **demo**: shift budget and savings-goal months by whole calendar months (#270)

## v1.61.1 (2026-09-11)

### Fix

- **demo**: enable Fluid compute and surface a missing Blob store loudly (#268)

## v1.61.0 (2026-09-10)

### Feat

- **demo**: per-visitor Vercel demo sandboxes persisted to Vercel Blob (#267)

## v1.60.0 (2026-09-09)

### Feat

- **savings-goals**: free-cash pool for deficit months, and investment-backed goals (#262)

## v1.59.0 (2026-09-06)

### Feat

- **investments**: add a Keren Hishtalmut investment kind (#259)

### Fix

- **insurance**: surface statement deductions we could not classify (#261)

## v1.58.0 (2026-09-06)

### Feat

- **dashboard**: redesign the budget card and add the yearly tab (#258)

## v1.57.1 (2026-09-06)

### Fix

- **insurance**: report real pension risk cost and stop the covers list bloating the card (#256)

## v1.57.0 (2026-09-06)

### Feat

- **categories**: collapse unused categories into their own section (#257)

### Fix

- **release**: sync frontend/package-lock.json version on every bump (#253)

## v1.56.3 (2026-09-05)

### Fix

- **e2e**: stop the isolated runner from leaking servers and losing shard results (#252)

### Refactor

- **budget**: drop the dead chevron from budget rule rows (#248)

## v1.56.2 (2026-09-05)

### Fix

- **budget**: drop the redundant tag line from project rules (#249)
- **insurance**: stop provider policy-ID reformats from forking Keren Hishtalmut duplicates (#247)

### Refactor

- **budget**: always show budget rules and tidy the status band header (#250)

## v1.56.1 (2026-09-05)

### Fix

- **insurance**: compact the insurance-covers panel on wide screens (#251)

## v1.56.0 (2026-09-05)

### Feat

- **dashboard**: replace breakdown legend with an instant slice tooltip (#246)

## v1.55.0 (2026-09-05)

### Feat

- **scraping**: allow parallel single-account scrapes and persist their status (#245)

## v1.54.1 (2026-09-05)

### Fix

- **security**: close the CodeQL log-injection and clear-text-logging alerts (#244)

## v1.54.0 (2026-09-05)

### Feat

- isolate Demo Mode per client (#241)

### Fix

- **scraper**: partition scraper registries by demo mode (#242)

## v1.53.0 (2026-09-04)

### Feat

- **budget**: fold budget-vs-actual into the summary band and trim the page chrome (#238)

## v1.52.3 (2026-09-04)

### Fix

- **ui**: replace dead inset-inline-* classes with real Tailwind utilities (#237)

## v1.52.2 (2026-09-04)

### Fix

- **deps**: update all Dependabot bumps and close every security alert

## v1.52.1 (2026-09-04)

### Fix

- **budget**: stop double-negating yearly spend and match all_tags case-insensitively

## v1.52.0 (2026-09-04)

### Feat

- **savings-goals**: surface the waterfall in the UI and on the monthly budget
- **savings-goals**: derive goal progress from a monthly surplus waterfall

## v1.51.2 (2026-09-03)

### Fix

- **deps**: Bump the backend-minor-patch group across 1 directory with 14 updates (#227)
- **deps**: Bump the frontend-minor-patch group across 1 directory with 20 updates (#228)

## v1.51.1 (2026-09-03)

### Fix

- unblock the dependency PRs (smoke-test budget, axios types) + align workflow docs (#229)

## v1.51.0 (2026-09-02)

### Feat

- **budget**: command-bar layout with per-rule trend sparklines

### Fix

- **budget**: tighten the yearly empty state and the rail trend header

## v1.50.3 (2026-08-22)

### Fix

- **scraper**: adapt HaPhoenix login to the new Auth0 Universal Login

## v1.50.2 (2026-08-22)

### Fix

- **scraper**: default future_months_to_scrape to 1 so current-month purchases are scraped

## v1.50.1 (2026-08-22)

### Fix

- **one-zero**: present Cloudflare mTLS client certificate to unblock scraping

## v1.50.0 (2026-08-05)

### Feat

- **retirement**: explain the readiness state behind an info icon
- **retirement**: add a fourth readiness state for solvent plans without FIRE
- **retirement**: remove dead Total Investments card, vehicle tooltips, depletion-truncated projection chart
- **demo**: make the demo retirement plan on track
- **dashboard**: add opt-in early retirement insights card

### Fix

- **rates**: make rate-point upserts atomic so concurrent seeding can't 500
- **tests**: assert savings-goal monthly_needed against the day-based runway
- **retirement**: cap the net worth projection at true depletion, in any phase
- **retirement**: preserve page workspace across route navigation
- **frontend**: satisfy fast-refresh lint on chart helper; stop focus-refetch churn
- **retirement**: keep cached values on screen during background refetches
- **retirement**: round all auto-filled amounts to whole shekels
- **retirement**: second-pass audit — override freezing, wrong pension autofill, UI/solver edge cases
- **retirement**: count synced KH investments once, not twice
- **retirement**: correct FIRE math — real terms, KH wealth, additional savings, on-track solvers

## v1.49.7 (2026-07-28)

### Fix

- **api**: render non-finite floats as null instead of 500ing
- **deps**: sync requirements.txt with the pyproject pins
- **deps**: batch the remaining Dependabot upgrades into one change

## v1.49.6 (2026-07-28)

### Fix

- **lint**: keep the new set-state-in-effect rule non-blocking
- **deps**: Bump the frontend-minor-patch group

## v1.49.5 (2026-07-28)

### Fix

- **deps**: Bump the backend-minor-patch group with 11 updates

## v1.49.4 (2026-07-28)

### Fix

- **bootstrap**: re-sync venv deps when poetry.lock changes

## v1.49.3 (2026-07-28)

### Fix

- **deps**: patch starlette, cryptography and click advisories
- **security**: block cross-origin writes, patch dependency CVEs, add scanning

## v1.49.2 (2026-07-25)

### Fix

- **transactions**: pin split_id dtype so the analysis concat stops warning

## v1.49.1 (2026-07-25)

### Fix

- **scraper**: stop discarding the One Zero long-term token
- **scraper**: type WAF blocks so they leave the GENERAL_ERROR bucket
- **scraper**: sync providers with upstream through abe6fb9

### Refactor

- **scraper**: move the One Zero TLS fingerprint to its own branch

## v1.49.0 (2026-07-25)

### Feat

- **accounts**: ask whether to keep or delete an account's data on disconnect

### Fix

- **scraper**: name the failing phase and join every log line to its history row
- **scraper**: record the provider's real login error instead of an enum label
- **scraping**: hold Resend for 30s from when the 2FA prompt first appears
- **routes**: validate analysis date params and unknown delete source
- **frontend**: bring mobile tap targets up to the documented minimum
- **frontend,backend**: repair refunded splits, stale UI data, and clipped chart labels
- **backend,scraper**: close a further 25 verified defects across the stack
- **app**: repair money-losing deletes, Visa Cal refunds, and mobile budget layout
- **analytics**: correct four money-affecting classification bugs

## v1.48.1 (2026-07-23)

### Fix

- **investments**: key balance-history series by id, not name

## v1.48.0 (2026-07-23)

### Feat

- **investments**: prime-linked rate type priced off the BoI series
- **liabilities**: support prime-linked and variable loans with new amortization methods
- **rates**: add Bank of Israel interest-rate series with seeded history

## v1.47.0 (2026-07-22)

### Feat

- **refunds**: show remaining amounts out of the expected total
- **dashboard**: add refunds tracking & overview card
- **refunds**: dense two-pane layout, suggested sources, inline notes
- **refunds**: redesign refunds experience with multi-refund transaction linking

## v1.46.1 (2026-07-21)

### Fix

- free project category on delete and drop bar-chart hover cursor

## v1.46.0 (2026-07-19)

### Feat

- harden app security with at-rest credential encryption and remote-access controls

### Refactor

- consolidate all OS-keyring access behind keyring_store

## v1.45.2 (2026-07-18)

### Fix

- **ops**: logging config, restore migrations, env-read timing, scraper hardening
- **api**: reject NaN/Infinity in numeric request fields
- **scraper**: report typed scraper errors with their real error_type
- **budget**: guard missing Total Budget rule; 404 missing rules; drop asserts
- **backend**: stop swallowing DB errors in the transactions repository
- **api**: global BadRequestException handler; stop leaking internals in 500s
- **scraper**: stop the Playwright driver on unexpected launch failure
- **scraper**: never leave an account locked when the history write fails
- **api**: scope transaction-by-id lookup to its source table
- **frontend**: route retirement and rule-preview queries through the key registry
- **frontend**: route transaction deletes through useMutation
- **i18n**: correct broken translation key paths
- **security**: fail closed on the shared Vercel deployment
- **security**: mask stored secrets in credentials API responses

### Refactor

- **frontend**: convention fixes, typed APIs, and page decomposition
- **backend**: decompose investments/analysis services and transactions repository
- **budget**: split budget_service into a package by budget kind
- **scraper**: consolidate provider parsing helpers; add 163 parsing tests
- **backend**: remove dead TransactionsService methods
- **backend**: route transaction reads through the service layer
- **backend**: move prior-wealth data migration from lifespan to Alembic
- **backend**: extract shared transaction classification module

### Perf

- **frontend**: hoist SortIcon/SortableHeader to module scope
- **backend**: memoize hot per-investment reads; batch pending-refund links
- **backend**: single-statement bulk tagging with one recalc per account
- **budget**: batch the per-category and per-tag full-table re-reads
- **backend**: batch split-children queries per source table

## v1.45.1 (2026-07-18)

### Fix

- center donut label on the ring regardless of legend height

## v1.45.0 (2026-07-18)

### Feat

- shared ChartLegend content component (Plotly-style muted legend)

### Fix

- **e2e**: wait for snapshot pre-population before editing in save-plan test
- **e2e**: scroll Cash Flow card into view before asserting its Sankey SVG
- cover all focusable chart descendants in tap focus-ring fix
- suppress chart focus ring unconditionally on tap
- Sankey column labels + mobile tap focus ring on charts

### Refactor

- replace Plotly with Recharts, dropping ~5MB from the bundle

### Perf

- **e2e**: merge same-page test groups to cut redundant dashboard boots
- **e2e**: drop hidden dashboard boot from navigateTo helper

## v1.44.1 (2026-07-17)

### Fix

- keep read-only e2e project shardable in CI

## v1.44.0 (2026-07-17)

### Feat

- **frontend**: central query-key factory with uniform demo scoping
- **backend**: add /transactions/uncategorized-count endpoint
- **backend**: add session-scoped DataFrame cache with commit/rollback invalidation

### Fix

- **scripts**: with_server.py verifies port ownership, kills process groups, logs server output
- **frontend**: migrate stale snapshot-delete cache patch to factory key
- **frontend**: scope transaction-list cache patches to list keys, guard non-array data
- **backend**: exclude orphaned split rows from uncategorized count to mirror merged view
- **backend**: drop global Session.rollback monkey-patch, rely on after_rollback event

### Refactor

- **frontend**: fold yearly-budget keys from main into query-key factory
- **frontend**: route prefetch on canonical keys; bump PERSIST_BUSTER to v3
- **frontend**: all pages and mutation invalidations on canonical query keys
- **frontend**: dashboard cluster on canonical query keys
- **frontend**: shared hooks + sidebar on canonical query keys; sidebar badge uses count endpoint

### Perf

- **backend**: share vectorized income source labels, drop row-wise apply
- **backend**: vectorize get_income_expenses_over_time monthly aggregation
- **backend**: memoize get_data_for_analysis per session, drop scoped monkey-patch memo
- **backend**: memoize TransactionsRepository.get_table per session

## v1.43.1 (2026-07-17)

### Fix

- **scripts**: stop with_server.py freezing servers mid-e2e-run
- **e2e**: always reset demo mode after Playwright runs

## v1.43.0 (2026-07-11)

### Feat

- **budget**: category-conflict banner + project-category error surfacing
- **budget**: category-conflicts endpoint + project-create 400
- **budget**: block monthly/yearly rules on project-owned categories
- **budget**: block project on budget-used category + filter project picker
- **budget**: category-level project/monthly/yearly conflict helpers
- **budget**: yearly rule modal with MultiSelect tags and inline conflict error
- **budget**: yearly budget view with roll-up strip and rule rows
- **budget**: add Yearly tab, YearHeader, and stub view
- **budget**: yearly budget API client methods and types
- **budget**: yearly routes + monthly-edit mutual-exclusion guard
- **budget**: monthly view excludes yearly-claimed tags + blocks/skip conflicts
- **budget**: yearly auto-carry-forward with conflict skip + analysis bundle
- **budget**: YearlyBudgetService with view, summary, alerts, validation
- **budget**: shared monthly/yearly tag-conflict helper
- **budget**: repository writes derived period_type and reads by it
- **budget**: add period_type discriminator column + migration

### Fix

- **budget**: guard project-rule category change + surface project-create error
- **budget**: block yearly-vs-yearly tag overlap within a year
- **budget**: safe yearly copy (no data loss), render biggest overspend, lint
- **budget**: use themed confirm dialog + reset yearly alert on year change

### Refactor

- **budget**: monthly/project services filter by period_type

## v1.42.0 (2026-07-11)

### Feat

- **dashboard**: readable segment labels — auto-contrast ink, 10px, fit-based
- **dashboard**: lead KPI cards with the 3-month average (3 → 6 → 12 order)
- **dashboard**: rescale ledger bars, flag outliers, and compact the KPI cards
- **dashboard**: cap Income & Expenses views to 12 months with "Show earlier months"
- **dashboard**: consolidate Income & Expenses KPI tiles into two trend cards
- **dashboard**: redesign Income & Expenses card with ledger + composition views

### Fix

- **e2e**: repoint chart-touch-zoom to the Net Worth card after Plotly removal

## v1.41.1 (2026-07-10)

### Fix

- **serverless**: guard VERCEL lifespan before keyring-backed import

## v1.41.0 (2026-07-10)

### Feat

- **dashboard**: update-balance chip on the bank KPI card breakdown
- **frontend**: add shared UpdateBankBalanceModal + bankBalance i18n

### Refactor

- **datasources**: use shared UpdateBankBalanceModal instead of inline editor

## v1.40.0 (2026-07-10)

### Feat

- **dashboard**: expandable source names in income-by-source table

## v1.39.3 (2026-07-10)

### Fix

- **frontend**: sort category/tag options and fill select on inline create

## v1.39.2 (2026-07-10)

### Fix

- **budget**: render net-refund budget rows as credit, not overspend

## v1.39.1 (2026-07-10)

### Fix

- **scraper**: launch scraper on captured main loop from sync route

## v1.39.0 (2026-07-10)

### Feat

- **dashboard**: split charts panel into per-chart cards with migration
- **scraper**: circuit-break OneZero OTP prepare after a Twilio SMS block
- **scraper**: dedupe Scrape All against already-active scrapers
- **scraper**: resend 2FA in place from the frontend with a cooldown
- **scraper**: resend OTP in place without restarting the scrape
- **scraper**: rate-limit OneZero OTP prepare requests
- **dashboard**: show percent delta in net worth monthly change rows
- **dashboard**: show last-3-months net worth change in KPI card

### Fix

- **budget**: serialize month auto-fill to stop concurrent rule duplication
- **scraper**: don't POST the cancel sentinel to OneZero /otp/verify
- **scraper**: single-flight scraper launches and fix OTP callback race

### Refactor

- **dashboard**: extract CategoryBreakdownCard from charts panel
- **dashboard**: extract CashFlowCard from charts panel
- **dashboard**: extract IncomeExpensesCard from charts panel
- **dashboard**: extract NetWorthCard from charts panel
- **scraper**: apply final-review cleanups (exception chaining, shared block message, drop dead param, comments)
- **dashboard**: use compact MM.yy month labels in net worth change

### Perf

- **frontend**: prefetch route data on nav-link intent
- **dashboard**: defer below-the-fold cards until scrolled into view
- **analytics**: value net worth at all month ends in one pass
- **api**: run blocking route handlers in the threadpool

## v1.38.0 (2026-06-21)

### Feat

- **retirement**: card-style fields, rounded snapshots, 12-month expenses
- **retirement**: replace read-only status cards with editable snapshot fields
- **retirement**: add monthly income field with 6-month salary average default

### Fix

- **retirement**: contain scraped-default hint buttons inside their cards
- **migration**: skip monthly_income migration when retirement_goal table absent
- **migration**: correct down_revision for monthly_income migration
- **retirement**: remove step restriction on keren hishtalmut inputs

## v1.37.2 (2026-06-20)

### Refactor

- **investments**: move Add New Investment button into Active Investments row

## v1.37.1 (2026-06-20)

### Refactor

- **dashboard**: compact recent transactions rows and remove auto-tag chip

## v1.37.0 (2026-06-20)

### Feat

- **dashboard**: dynamic card sizing with content-driven rows and spending calendar improvements

## v1.36.0 (2026-06-20)

### Feat

- **transactions**: default the transactions table to 100 rows per page

## v1.35.0 (2026-06-20)

### Feat

- **dashboard**: give every card a uniform fixed height with internal scroll
- **dashboard**: make income-by-source card half-width
- **dashboard**: show income source share to one decimal place
- **dashboard**: make income-by-source breakdown table collapsible
- **dashboard**: register income_by_source card
- **dashboard**: add IncomeBySourceCard (donut + table)
- **i18n**: add income-by-source card strings (en+he)
- **api**: add getIncomeBySource client method
- **analytics**: expose GET /analytics/income-by-source
- **analytics**: add get_income_by_source date-range aggregate

### Fix

- **e2e**: use type import for Playwright Page to satisfy eslint

### Refactor

- **dashboard**: load income-by-source donut via shared LazyPlot

## v1.34.0 (2026-06-20)

### Feat

- **dashboard**: make spending calendar (heatmap) half-width
- **dashboard**: show card size badge in the layout settings list
- **dashboard**: render cards in a half/full-width 2-column grid
- **dashboard**: declare per-card size with cardSize helper

### Fix

- **test**: use type imports to satisfy consistent-type-imports lint

## v1.33.2 (2026-06-20)

### Fix

- **scraper**: dedup carried pending tags to prevent cartesian insert
- reconcile pending scrapes, scope month overrides per table, cache parity
- **frontend**: use typeof guard for requestIdleCallback warmup
- **frontend**: pre-bundle plotly in vite dev server
- **frontend**: add dir=auto to truncated user data for RTL
- **budget**: return 404 instead of IndexError when project total rule is missing

### Perf

- **frontend**: warm plotly chunk on idle and widen chart e2e timeouts
- **investments**: batch per-investment queries in get_all_investments
- **frontend**: lazy-load Plotly to shrink main bundle 5.8MB -> 1.1MB

## v1.33.1 (2026-06-20)

### Fix

- **scraper**: sync discount, leumi, visa-cal, yahav with upstream

## v1.33.0 (2026-06-20)

### Feat

- **scraping**: show failure reason on mobile and for unknown errors
- **data-sources**: add OneZero re-authenticate (force 2FA) button
- **scraping**: thread force_2fa through api client and useScraping
- **scraping**: accept force_2fa in start request
- **scraping**: strip stored token and forward force_2fa flag
- **scraper**: persist refreshed OneZero token after forced 2FA
- **scraper**: expose freshly obtained OneZero long-term token

### Fix

- **scraper**: drop OneZero OTP-prepare retries to avoid SMS-fraud blocks
- **scraper**: include response body in OneZero HTTP error logs
- stop scrape failures from duplicate transactions and OneZero OTP

### Refactor

- **scraper**: capture HTTP error bodies in shared fetch util

## v1.32.0 (2026-06-06)

### Feat

- **categories**: show disabled delete button for protected categories
- **categories**: move auto-tagging rules to top, pair search with add button

### Fix

- **categories**: avoid duplicate protected-delete tooltip

## v1.31.0 (2026-06-06)

### Feat

- **budget**: aggregate freshness sources by shared missing window
- **budget**: show missing scrape date range instead of "N ago"
- **budget**: surface scrape freshness on monthly KPI cards

### Fix

- **budget**: clamp missing scrape range to the viewed month
- **budget**: exclude insurance sources from freshness check

### Refactor

- **budget**: rework freshness UX from PR feedback

## v1.30.0 (2026-06-06)

### Feat

- **demo**: seed two budget month overrides in demo data
- **budget**: move a transaction to an adjacent month in the monthly budget

### Fix

- **demo**: shift budget month overrides with their transactions

## v1.29.2 (2026-06-05)

### Fix

- use Total Budget cap for budget-vs-actual trend chart

### Refactor

- drop the per-rule-sum fallback in budget trend

## v1.29.1 (2026-06-03)

### Fix

- **frontend**: RTL-aware slide animations and logical scroll padding
- **routes**: validate scrape period, async onboarding, typed responses
- **scraper**: enforce scrape timeout and stop leaking browsers
- **frontend**: SQLite boolean render, stable split keys, i18n label
- **scraper,insights**: surface HTTP errors and guard division

### Refactor

- **analytics**: share NON_EXPENSE_CATEGORIES, fix mask typos

### Perf

- **investments**: groupby daily aggregation and de-N+1 portfolio overview
- **analytics**: drop O(N^2) Sankey lookup, vectorize labels, groupby months
- **repos**: replace N+1 loops with bulk statements; atomic snapshot upsert
- **db**: add indexes on hot analytics/scraping/snapshot columns

## v1.29.0 (2026-05-31)

### Feat

- **dashboard**: ship new cards as beta — hidden by default + Beta badge
- **dashboard**: smooth @dnd-kit sortable layout editor + settings close button
- **dashboard**: user-customizable card order + visibility
- net same-merchant refunds in recurring + subtract upcoming bills from safe-to-spend
- add savings goals and spending heatmap to the dashboard
- add recurring-charge detection and insight cards
- add current-month cash-flow forecast and 'safe to spend' dashboard hero

### Fix

- **dashboard**: force touch-action:none so cards actually drag on touch/trackpad
- **dashboard**: make the whole card row draggable in the layout editor
- cut recurring-charge false positives with stability + regularity gates

## v1.28.0 (2026-05-30)

### Feat

- OR-chain description conditions when adding a rule from multiple transactions
- open auto-tagging rules in a full-screen modal from Categories
- move auto-tagging rules to Categories page with add/view-rule quick action

### Fix

- derive rule keywords as verbatim substrings so contains rules match
- open auto-tagging rules editor/manager full-screen via portal
- render rule editor full-screen when opened from the bulk actions bar

### Refactor

- seed auto-tag rules with the full description verbatim

## v1.27.1 (2026-05-30)

### Fix

- **transactions**: always render eraser button, disabled when untagged
- **transactions**: use 150px description column width
- **transactions**: use 200px description column width instead of 300px
- **transactions**: widen description column so it shows more than ~3 chars

## v1.27.0 (2026-05-30)

### Feat

- use Plotly native zoom mode on touch + persist the zoom
- double-tap-then-drag to zoom charts on touch

### Fix

- stop charts hijacking single-finger scroll as zoom on touch

## v1.26.0 (2026-05-29)

### Feat

- **budget**: settings to control budget-alert threshold and disable alerts

## v1.25.0 (2026-05-29)

### Feat

- **budget**: single spent gauge + prominent collapsed pending refunds
- **budget**: collapsible refunds, month-transactions view, title-click collapse, project drilldown
- **budget**: full-width tabs + collapse rule cards into the Total Budget card
- **budget**: auto-fill future months, drop Replicate button, restyle month header
- **budget**: add per-month spend chart to the project budget tab
- **budget**: redesign budget page for scannability, insights, and mobile

## v1.24.0 (2026-05-29)

### Feat

- **charts**: modern "soft gradient" styling for Plotly figures

### Refactor

- remove dead DashboardInsightsPanel component

## v1.23.4 (2026-05-29)

### Fix

- **frontend**: i18n leftover strings + restrict service-field operators
- repository-wide bug sweep across backend, scraper, and frontend

## v1.23.3 (2026-05-28)

### Fix

- **security**: bump pyarrow 17.0.0 -> 23.0.1 (PYSEC-2026-113)
- **security**: bump pyarrow 15.0.2 -> 17.0.0 (PYSEC-2024-161)
- **security**: bump vulnerable Python transitive deps
- **security**: patch axios CVEs, transitive deps, and harden uninstall shell-out

## v1.23.2 (2026-05-24)

### Fix

- **setup**: auto-bootstrap .venv on first `npm run backend` in a worktree

## v1.23.1 (2026-05-24)

### Fix

- **splits**: scope split lookup to source table

## v1.23.0 (2026-05-23)

### Feat

- **i18n**: bulk clear + confirmation modal strings (en + he)
- **transactions**: bulk clear category/tag with confirmation modal
- **i18n**: clear category/tag tooltip strings (en + he)
- **transactions**: per-row remove category/tag icon

### Fix

- **i18n**: consolidate per-row eraser aria-label under transactions.bulk key
- **test**: use undefined instead of null for missing category/tag in TransactionsTable test

## v1.22.0 (2026-05-23)

### Feat

- **transactions**: default auto-tagging rule conditions to OR

### Fix

- **SelectDropdown**: stop list from jumping while hovering options
- **tagging-rules**: show all matching transactions in rule editor
- **rules**: allow typing negative amounts in auto-tagging rule editor
- **i18n**: flip horizontal chevron and arrow icons in RTL
- **transactions**: split modal sends unique_id, not source-institution id

## v1.21.1 (2026-05-16)

### Fix

- **analytics**: include investment gains and cash in net worth, isolate cash from bank
- **startup**: run alembic upgrade head on lifespan boot

### Perf

- **investments**: sample balance-over-time at meaningful dates, not daily
- **investments**: patch snapshot cache on delete instead of refetching

## v1.21.0 (2026-05-16)

### Feat

- **data-sources**: show provider logos on account cards and connect modal

## v1.20.1 (2026-05-16)

### Fix

- **build**: stop shipping a macOS DMG, document source build instead

## v1.20.0 (2026-05-16)

### Feat

- **scraper**: handle Hapoalim's conditional SMS-OTP and defer 2FA status flip

### Refactor

- **scraper**: move _tfa_scrapers_waiting to adapter.py

## v1.19.7 (2026-05-09)

### Fix

- **macos**: make Gatekeeper-fix script auto-launch the app

## v1.19.6 (2026-05-09)

### Fix

- **build**: use Homebrew Python on macOS so binary works on Tahoe

## v1.19.5 (2026-05-09)

### Fix

- **build**: drop --deep from re-sign step to fix hdiutil "Resource busy"

## v1.19.4 (2026-05-09)

### Fix

- **build**: actually add missing codesign re-sign step to build_dmg.sh

## v1.19.3 (2026-05-09)

### Fix

- **dmg**: switch DMG format from UDBZ (bzip2) to UDZO (zlib)

## v1.19.2 (2026-05-09)

### Fix

- **build**: tighten icon plumbing on both platforms + restore macOS fixes

## v1.19.1 (2026-05-09)

### Fix

- **ci**: detach stale "Finance Analysis" volumes before hdiutil create

## v1.19.0 (2026-05-09)

### Feat

- **categories**: use centered dialog layout on all screen sizes
- **categories**: replace accordion with responsive grid + detail panel
- **categories**: add CategoryDetailPanel side-sheet/dialog component
- **categories**: click-to-rename name, remove header buttons, delete in right zone
- **categories**: 3-zone card layout with always-visible action buttons

### Fix

- **e2e**: gate grid card assertion on categories GET response
- **e2e**: update categories specs for new grid/panel design
- **categories**: add item name interpolation to confirm dialog locale strings
- **categories**: use interpolation for addTagTo modal title
- **categories**: shrink name wrapper so rename click target matches text width
- **categories**: add data-testid to header row, fix unit test for expand

### Refactor

- **categories**: extract constants, add zIndex prop to IconPickerModal

## v1.18.0 (2026-05-08)

### Feat

- **build**: self-contained PyInstaller-bundled desktop app on macOS + Windows

### Fix

- **ci**: bump build-smoke bundle-size cap from 600 MB to 2 GB
- **ci**: put NSIS on PATH after choco install on Windows
- **build**: resolve Windows .cmd executables via shutil.which
- **build**: make build_app.py print ASCII + force UTF-8 on Windows
- **deps**: regenerate poetry.lock for the new [build] group

### Refactor

- **build**: use system Chrome/Edge instead of bundled Chromium

## v1.17.1 (2026-05-08)

### Refactor

- **categories**: remove redundant in-page title

## v1.17.0 (2026-05-08)

### Feat

- **install**: in-app update notifier + cross-platform uninstall + cleaner Windows installer

### Fix

- **vercel**: add httpx to requirements.txt for serverless deploy

## v1.16.0 (2026-05-08)

### Feat

- **insurance**: replace ad-hoc empty div with EmptyState component
- **liabilities**: remove icon from empty state, add demo mode secondary
- **investments**: remove icon from empty state, add demo mode secondary
- **budget**: show empty state when no budget rules are configured
- **transactions**: show onboarding empty state when no transactions exist
- **dashboard**: show onboarding empty state when database is empty
- **i18n**: add emptyStates translation keys (en + he)
- **ui**: add DemoModeConfirmPopover inline confirmation component
- **ui**: extend EmptyState with optional icon and steps prop

### Fix

- **ui**: disable Cancel button during demo mode enable to prevent double-close

## v1.15.2 (2026-05-08)

### Fix

- **release**: produce a real macOS .app bundle inside the DMG and pick a free port at launch

## v1.15.1 (2026-05-08)

### Fix

- **api**: triage the schemathesis 5xx baseline + promote api-fuzz to a hard gate

## v1.15.0 (2026-05-08)

### Feat

- **frontend**: add 3-step onboarding wizard at /onboarding
- **frontend**: add EmptyState component and wire it into Liabilities + Investments
- **backend**: add /api/onboarding/status endpoint

### Fix

- **dataflow**: stop diagram from panning on mouse hover without click
- **e2e**: assert on Layout sidebar nav, not page-body h1

## v1.14.5 (2026-05-05)

### Fix

- **rtl**: put ₪ to the right of digits and make currency strings bidi-stable
- **rtl**: unify shekel-sign placement across KPI cards
- **rtl**: clip user data on the right end and stop signed-number bidi flips
- **investments**: resolve Sparkline NaN crash and RTL bidi-flipped percent deltas

## v1.14.4 (2026-05-03)

### Fix

- **frontend**: correct demo-mode location copy and clean up i18n
- **frontend**: improve mobile drawer, sankey labels, and minor UX
- **frontend**: wire up transaction edit modal and fix mobile cell bleed
- **frontend**: clarify pension card layout on insurances page
- **frontend**: centralize budget/liability number and date formatting
- **frontend**: unify dashboard delta and currency formatting
- **frontend**: align API path trailing slashes with backend routes
- **backend**: guard analytics and budget services against empty database

## v1.14.3 (2026-04-26)

### Fix

- **dashboard**: stage inline tag edits in local state, commit only on Done
- **dashboard**: patch tx cache directly so inline tag edits reflect immediately
- **SelectDropdown**: skip search auto-focus on touch devices
- **dashboard**: keep inline tag panel open after category/tag selection

## v1.14.2 (2026-04-25)

### Fix

- **dashboard**: keep budget section visible for months with no rules

## v1.14.1 (2026-04-25)

### Fix

- **budget**: clamp Other Expenses budget to 0 when over-allocated

## v1.14.0 (2026-04-25)

### Feat

- **dataflow**: rewrite platform feature cards and callouts as feature highlights

## v1.13.1 (2026-04-25)

### Fix

- **demo**: use all_tags sentinel + remove tagless transactions

## v1.13.0 (2026-04-25)

### Feat

- **frontend**: network-failure toast, credential cache exclusion, global mutation invalidation
- **frontend**: add PWA shell with offline-first React Query cache

### Fix

- **security**: override transitive serialize-javascript to ^7.0.5
- **pwa**: restore lockfile resolved URLs (Vercel deploy fix)
- **pwa**: move icon generator out of frontend/
- **pwa**: revert to generateSW; surface network failures via axios interceptor
- **pwa**: pin workbox-* runtime modules as direct deps

### Perf

- **frontend**: debounce global query invalidation by 200ms

## v1.12.0 (2026-04-25)

### Feat

- **frontend**: clean up Monthly Budget header button layout

### Fix

- **frontend**: refresh sibling months after budget auto-fill
- **frontend**: scope auto-copy notice to its month and explain why

## v1.11.0 (2026-04-25)

### Feat

- **budget**: in-app budget alerts with sidebar bell

### Fix

- **budget-alerts**: sync dismissals across bell + popup instances
- **budget-alerts**: portal popup so overlay covers viewport on mobile
- **budget-alerts**: stronger mobile backdrop blur + scroll lock
- **demo**: apply date shift on Vercel cold start

## v1.10.0 (2026-04-25)

### Feat

- **frontend**: redesign auto-tagging rule editor for mobile

## v1.9.0 (2026-04-25)

### Feat

- **frontend**: inline category/tag create-on-the-fly across remaining forms

## v1.8.1 (2026-04-25)

### Fix

- **investments**: align icon row heights on investment card

## v1.8.0 (2026-04-25)

### Feat

- **insurance**: allow renaming pension and Keren Hishtalmut funds

### Fix

- **insurance**: preserve custom Investment.name when renaming KH fund
- **insurances**: wire fund rename UI into the routed page
- **insurances**: keep rename pencil visible on narrow viewports

### Refactor

- **insurance**: keep KH name propagation unconditional in both directions

## v1.7.0 (2026-04-25)

### Feat

- **insurances**: preview switcher for insurance card header layouts

### Refactor

- **insurances**: finalize policy card header with accent stripe

## v1.6.0 (2026-04-25)

### Feat

- **investments**: polish — tooltips, snapshot edit, withdrawals, empty state
- **investments**: tap-to-toggle notes tooltip + monthly deposits column

### Fix

- **investments**: contain table horizontal scroll inside the modal
- **investments**: tidy snapshot table layout — center columns, profit col

## v1.5.0 (2026-04-25)

### Feat

- include insurance transactions in investment calculations
- sync hishtalmut investments from insurance scraper post-save hook
- add sync_from_insurance to InvestmentsService
- add get_by_insurance_policy_id to InvestmentsRepository
- add migration for insurance_policy_id column
- add insurance_policy_id column to Investment model

### Fix

- **demo**: backfill hishtalmut investments for frozen demo DB
- **vercel**: add insurance_policy_id to frozen demo DB on cold start
- support snapshot-only investments and multiple hishtalmut policies
- handle existing investments in hishtalmut sync and add backfill endpoint
- use batch_alter_table for SQLite-compatible migration

### Refactor

- drop unreachable empty check after get_by_id
- eliminate create+update race in hishtalmut sync
- always include policy_id in hishtalmut investment tags

## v1.4.0 (2026-04-25)

### Feat

- **demo**: add israeli-salary-knowledge skill + split pension across Makifa/Mashlima per individual
- **demo**: extend to 3 years and enrich with couple-with-kids lifestyle
- **demo**: cover tag-budgets, split sources, refund-on-split, operator variety, prior wealth
- **demo**: cover retirement goal, multi-envelope cash, paid-off liability, second bank account

### Fix

- **demo**: align pension/KH deposits with Israeli law and reduce inflated balances

## v1.3.0 (2026-04-24)

### Feat

- **dataflow**: bound diagram in its own viewport with drag-to-pan

### Fix

- **dataflow**: size SVG from visual rect so scroll area matches zoom
- **dataflow**: stop scroll area from leaking past the zoomed diagram
- **dataflow**: align connection SVG with zoomed node positions
- **dataflow**: scope zoom to diagram, stack feature cards on mobile
- **dataflow**: opaque sticky header + zoom controls on mobile
- **dataflow**: scroll column headers with content on mobile
- **dataflow**: responsive layout for mobile screens

## v1.2.3 (2026-04-22)

### Fix

- **layout**: scroll to top on route change

## v1.2.2 (2026-04-22)

### Fix

- **security**: encode URL params, sanitize error logs, add CSP, tighten CORS

## v1.2.1 (2026-04-18)

### Fix

- **security**: harden path handling, CORS, headers, and backup restore

## v1.2.0 (2026-04-18)

### Feat

- **ui**: replace browser confirm/alert with custom dialogs
- **categories**: redesign categories page with accordion layout and search
- **i18n**: add Hebrew support to data flow diagram page
- enhance data flow diagram with missing features and polish
- add interactive data flow diagram page
- add comprehensive UI tests and features document
- autofill retirement calculator fields from scraped insurance data
- **backup**: add manual database backup and restore via settings UI
- **demo**: add multi-link and auto-split refund test scenarios
- **demo**: add diverse refund scenarios (pending, partial, resolved, closed)
- **refunds**: add close button and partial progress to budget PendingRefundsSection
- **refunds**: add full management UI to RefundsView (link, close, cancel, unlink)
- **refunds**: fetch partial refunds in LinkRefundModal, show remaining
- **refunds**: add i18n keys for close, unlink, and partial refund UI
- **refunds**: add closed status type and close API method
- **refunds**: auto-split refund transaction when amount exceeds remaining
- **refunds**: update budget adjustment to include partial remaining, exclude closed
- **refunds**: add close_pending_refund endpoint for accepting partial refunds
- **refunds**: add unlink_refund service method with status recalculation
- **budget**: enable link refund from budget pending refunds section
- add remote access launch configs for Tailscale
- **sidebar**: slim full-width mobile top bar with auto-hide on scroll
- **sidebar**: redesign mobile sidebar as full-width dropdown grid
- **dashboard**: add mobile tap-to-reveal action buttons on transactions
- **frontend**: native mobile feel — touch UX, chart hover fix, tap feedback
- **frontend**: add mobile infrastructure — scroll lock, safe areas, dvh, iOS fixes
- **liabilities**: add loan amount to liability cards
- **demo**: add Personal Loan with missing receipt and payment gaps
- make Israeli Savings Vehicles always visible
- move unit suffixes from input to field label
- make retirement form fields compact and dense
- add longevity check and life expectancy suggestion to retirement planner
- separate Calculate (preview) from Save Plan (persist)
- move adjust-plan suggestions to KPI cards in projections
- replace auto-adjust toggles with post-calculation suggestions
- add auto-adjust solver for retirement calculator fields
- enhance early retirement calculator with 7 improvements
- add early retirement calculator page
- **liabilities**: add total debt line to debt over time chart
- **liabilities**: replace paid-off checkbox with sections, add debt charts
- **liabilities**: add LiabilityTransactionsTableFields to constants
- **liabilities**: add tag auto-detection and missing payment generation
- **liabilities**: add loan type and interest label to card metadata
- **liabilities**: limit actual vs expected to current month, restore total interest card
- **liabilities**: split interest into paid vs remaining in analysis
- **liabilities**: add demo data with Mortgage and Car Loan liabilities
- **liabilities**: use tag dropdown and disable add when no tags available
- **liabilities**: add Liabilities page with cards, modals, and analysis
- **liabilities**: add frontend API service, i18n, and navigation
- **liabilities**: add API routes and register in main app
- **liabilities**: add LiabilitiesService with amortization calculation
- **liabilities**: add LiabilitiesRepository with CRUD operations
- **liabilities**: add Liability model and Tables enum entry
- **frontend**: add full mobile responsiveness across the entire app
- add GitHub Actions workflow for PR preview deployments
- add Vercel project configuration
- add slim requirements for Vercel serverless function
- add Vercel serverless adapter for FastAPI
- gate optional routes for serverless compatibility
- **dashboard**: add enriched analytics figures with horizontal charts and KPI cards
- **frontend**: improve net worth chart with dual y-axis and dark hover tooltips
- **frontend**: add i18n support to Insurances page
- **frontend**: add React Error Boundary for graceful error handling
- **frontend**: add accessibility attributes to interactive components

### Fix

- restore app import in Vercel entry point
- **deps**: resolve 12 npm security vulnerabilities via audit fix
- **categories**: correct invalid Tailwind class for search icon position
- **categories**: disable delete button on protected categories
- remove early withdrawal text from pension tooltip
- **insurance**: hide pension-only columns for keren hishtalmut and fix mobile card layout
- auto-fill retirement form with scraped insurance defaults
- remove commas from pension makifa memo numbers
- cap keren hishtalmut demo deposits to realistic amounts (<=1500)
- add employer names to demo insurance descriptions and ensure all pension txns have memo
- use fixed amounts for insurance demo deposits
- use correct i18n key in mobile auto-tagging panel
- **frontend**: round 2 review — hooks rule, duplicate icon, i18n
- **frontend**: address component review findings
- **frontend**: address code review findings before merge
- **budget**: add missing query invalidation to copyMutation
- **demo**: fix refund demo data filters, regenerate demo DB
- **ui**: add text label to unlink button for clarity
- **ui**: fast 500ms tooltips on icon buttons, always-visible unlink button
- **refunds**: prevent duplicate transaction linking, allow unlink from resolved
- **ui**: fix checkmark overlap in LinkRefundModal transaction list
- **refunds**: guard link_refund against closed/resolved records
- **refunds**: fix route shadowing, guard closed unlink, remove dead code, fix i18n
- **refunds**: compute total_refunded/remaining in get_all_pending, fix max constraint and stale docs
- **budget**: sort refund transactions by date descending in link modal
- use full Tailscale CLI path on macOS
- **liabilities**: fix dense table headers in analysis modal on mobile
- **liabilities**: fix notes tooltip overflow, use tap-to-toggle
- **dashboard**: fix mobile action button text and icon inconsistencies
- **budget**: tap-to-reveal link/cancel buttons on pending refunds (mobile)
- **budget**: show edit/delete buttons on dedicated row on mobile
- **TransactionsTable**: hide checkboxes on mobile, move account column last
- **layout**: reduce mobile page padding from 16px to 8px
- **frontend**: fix floating panels, legends, and budget overflow on mobile
- **SelectDropdown**: fix +create new layout on mobile
- **frontend**: prevent browser pull-to-refresh on app body
- **frontend**: apply mobile responsiveness to new Liabilities and Retirement pages
- **liabilities**: allow recreating a liability with an existing tag
- **demo**: Personal Loan missing data reflects scraping start date
- **liabilities**: hide principal/start_date fields until tag is selected
- **demo**: fix demo mode toggle failing on schema mismatch
- **frontend**: add type annotations for debt-over-time query data
- **liabilities**: review fixes and actual transaction-based charts
- address PR #31 review — repo pattern, Pydantic v2, response models
- remove pension age note from gender field label
- shorten Monthly Pension label
- move gender pension note into label for grid alignment
- move Bituach Leumi checkbox into label row for grid alignment
- align form inputs in retirement goal form
- allow 2 decimal places on percentage fields
- remove early pension withdrawal (age 60) from retirement calculator
- round percentage fields to avoid floating-point display errors
- solvers now verify portfolio survives through life expectancy
- remove stub goal that was corrupting form state on Calculate
- prevent form fields from emptying on Calculate and fix Adjust Plan recalculation
- adjust plan buttons now update form and re-preview correctly
- clarify optimistic/conservative paths in net worth chart
- apply auto-adjusted solved value when submitting retirement form
- prevent form values from resetting after Calculate button press
- calculate button first-press behavior and chart y-axis labels
- **liabilities**: fix off-by-one in remaining balance calculation
- **liabilities**: use step lines in debt over time chart
- **liabilities**: fix total debt line using last-known balance interpolation
- **liabilities**: debt over time chart only shows actual payment data points
- **liabilities**: rename debt pie chart to "Current Debt"
- **models**: add LiabilityTransaction to __all__ exports
- **liabilities**: remove principal amount and start date fields from create form
- **liabilities**: hide principal/start date fields when receipt is detected
- **liabilities**: make cards denser with interest cost stat and larger text
- **liabilities**: add border to progress bar for visibility
- **demo**: use constant loan payment amounts matching amortization schedule
- **liabilities**: remove redundant total loan cost card from analysis
- **liabilities**: fix analysis modal crash and add total loan cost
- **vercel**: auto-enable demo mode on Vercel deployments
- **demo**: auto-fallback to demo database when no DB file exists
- **vercel**: disable framework auto-detection to prevent FastAPI conflict
- **vercel**: add vercel.json for build configuration
- **frontend**: fix remaining mobile responsiveness issues
- **transactions**: make bulk action bar fully opaque on mobile
- **budget**: show edit/delete buttons on mobile budget rules
- **dashboard**: fix insight tab bar clipping and chart height on mobile
- **dashboard**: fix KPI cards overflow on mobile
- **ci**: install uv in PR preview workflow
- reference 'vercel' environment for GitHub secrets
- create missing tables in demo DB on Vercel cold start
- resolve keyring import chain for Vercel serverless
- remove explicit Python runtime from vercel.json
- **dashboard**: fix debt payments chart axis, net worth line color, and date axis
- **dashboard**: fix net worth chart empty data by setting xaxis type to category
- **dashboard**: restore unified hover, dark hoverlabel, and dual y-axis on net worth chart
- **frontend**: remove orphaned JSX div tag in Investments page
- reset Dashboard and Investments to main (charts are in extracted components)
- **test**: remove unused import and fix misleading test docstrings
- **backend**: replace deprecated .dict() with .model_dump()
- **backend**: remove broad exception handlers that conflict with global handlers
- **backend**: add error handling to analytics, bank_balances, cash_balances, and tagging routes
- **frontend**: add i18n for aria-label strings in MultiSelect

### Refactor

- **categories**: remove stats badges from toolbar
- remove page titles and subtitles from all pages
- **frontend**: extract TransactionsTable sub-components and consolidate imports
- **frontend**: decompose Dashboard.tsx into focused sub-components
- **frontend**: extract shared utilities, Modal component, and data hooks
- **liabilities**: cleanup round 2 - unused imports, type hints, dedup
- **liabilities**: simplify code and remove redundancy
- **liabilities**: remove unnecessary tag creation on liability save
- review fixes — Pydantic response model, tests, error handling
- extract InsuranceAccountRepository and InsuranceAccountService
- **liabilities**: use LiabilityTransactionsTableFields constants in service
- remove PR preview workflow
- **ci**: remove PR comment step from preview workflow
- **frontend**: centralize chartTheme in plotlyLocale utility
- **frontend**: extract sub-components from Dashboard and Investments pages
- **frontend**: extract sub-components from Dashboard and Investments

## v1.1.1 (2026-03-21)

### Fix

- **frontend**: convert remaining physical properties in ResizableSplitPane for RTL
- **frontend**: replace remaining physical CSS properties with logical equivalents for RTL support
- **frontend**: replace physical CSS properties with RTL logical equivalents
- **ci**: use default GITHUB_TOKEN for get-version job

## v1.1.0 (2026-03-11)

### Feat

- **i18n**: add comprehensive guidelines for Hebrew/English bilingual UI implementation
- **dashboard**: add project expenses stacked bar toggle to monthly expenses chart (#18)
- add category and tag renaming with cascade updates
- **i18n**: translate Plotly chart axis dates to Hebrew
- add Hebrew i18n support with settings popup and RTL layout
- add settings popup, RTL layout support, and translate sidebar/search
- add i18n configuration with English and Hebrew translation files
- **frontend**: add InsurancesPrototype page with deposit breakdown columns
- **insurance**: add insurance accounts API route and frontend client
- **models**: add insurance_costs column to InsuranceAccount
- **scraper**: add stealth measures to BrowserScraper and enhance HaPhoenix scraper
- **skills**: add /sync-upstream-scraper command
- **hafenix**: add deposit year iteration (best-effort, needs live testing)
- **hafenix**: add hishtalmut detail scraping with deposits and liquidity date
- **hafenix**: rewrite fetch_data with account discovery and pension scraping
- **adapter**: save insurance account metadata and revert show_browser
- **models**: add InsuranceAccount ORM model for insurance metadata
- **scraper**: add optional metadata field to AccountResult
- **insurance**: add HaPhoenix scraper with full-stack integration
- **dashboard**: enhance KPI cards with MoM changes, expandable breakdowns
- **skills**: add scraper-development skill for guided provider creation
- **scraper**: add backend adapter bridging scraper framework to services
- **scraper**: update provider package exports
- **scraper**: port Visa Cal, Beyahad Bishvilha, and Behatsdaa scrapers
- **scraper**: port Leumi, Mizrahi, Yahav, and Union Bank scrapers
- **scraper**: port Beinleumi group (base + 4 wrappers) and Discount/Mercantile scrapers
- **scraper**: port Max, Isracard, and Amex credit card scrapers
- **scraper**: port Hapoalim and OneZero bank scrapers
- **scraper**: add dummy test scrapers and CLI entry point
- **scraping**: enable mobile OTP autofill on 2FA input
- **scraper**: add core framework classes and provider config registry
- **scraper**: add utility modules for browser automation and data processing
- **scraper**: scaffold Python scraper package with data models and exceptions
- **investments**: add portfolio balance history chart, edit modal, and card improvements
- **investments**: redesign investment cards with sparkline and improved metrics
- **ui**: add monthly/projects budget toggle with fixed-height layout
- **ui**: show account column by default in transactions table
- **ui**: replace collapsible insight cards with tabbed navigation
- **ui**: show toast when budget rules are auto-copied
- trigger auto-fill in monthly analysis for current month
- **ui**: add month navigation to dashboard budget card
- **budget**: add auto_fill_empty_months to MonthlyBudgetService
- **demo**: use real provider names and add salary tags
- **ui**: enhance transactions card with inline actions, tagging, and rule matching
- **ui**: enhance dashboard and categories UX
- **ui**: replace loading text with skeleton placeholders
- **ui**: apply label humanization across all components
- **ui**: add notification badges to sidebar nav items
- **ui**: sort categories alphabetically
- **ui**: show balance and gain/loss on investment cards
- **ui**: humanize data sources labels, group by type, add button tooltips
- **ui**: add budget summary header and compact progress bars
- **ui**: simplify transactions default view with column toggle and category pills
- **ui**: add SemiGauge component for budget visualization
- **ui**: add Sparkline SVG component for trend indicators
- **ui**: add Skeleton loading placeholder component
- **ui**: add service and provider name humanization utilities
- add macOS support with setup/run scripts and DMG CI artifact
- add demo data seed script and pre-built demo database
- add demo data loading with date shifting on demo mode activation
- serve React static build from FastAPI in production
- add monthly expenses chart with budget-style calculation and averages
- compact dashboard KPI cards with inline account breakdowns
- add close date picker, fix snapshot bugs, update docs
- add flexible view toggle to Net Worth Over Time chart and remove Net Balance Over Time
- add expense/income toggle to bulk edit bar and document test mode
- unified inline bulk edit bar replacing per-row edit button
- add amount field to bulk-tag endpoint
- add staleness indicator showing last balance update date
- add balance snapshot UI - update balance modal, snapshots table, fixed-rate calculation
- show category and tag in pending refunds section
- add balance snapshot methods to frontend API client
- add balance snapshot API endpoints
- add snapshot service methods and snapshot-aware KPI calculations
- remove ScrapingWidget from dashboard
- integrate scraping controls into data sources page
- add InvestmentSnapshotsRepository with full test coverage
- extract useScraping hook from ScrapingWidget
- add InvestmentBalanceSnapshot ORM model
- add investment_balance_snapshots table constant
- add scraping period selector with auto/manual date range options
- show last 4 digits of credit card number in account column
- wire up inline category/tag creation across all consumer modals
- add inline creation support to SelectDropdown with toTitleCase utility and useCategoryTagCreate hook
- add keyboard navigation to SelectDropdown
- add search filtering to SelectDropdown
- replace native select with custom styled dropdown for envelope picker
- make account selection a dropdown for editing cash transactions
- strict cash envelope selection with dropdown and wallet protection
- convert bulk account input to dropdown with known envelopes
- enable full editing of cash transactions with date, account_name, and bulk operations
- add CashBalancesCard component to Transactions page
- add migration method to seed cash_balances from transaction history
- add CashBalance API client methods
- add migrate and delete endpoints for cash balances
- include cash prior wealth in overview KPIs
- integrate cash balance recalculation in TransactionsService
- add cash balances API routes
- add CashBalanceService with unit tests
- create CashBalanceRepository
- create CashBalance ORM model
- add CASH_BALANCES table constant
- integrate BankBalanceService for prior wealth calculations in AnalysisService
- add income by source stacked bar chart to Dashboard
- add getIncomeBySourceOverTime to frontend analyticsApi
- add /analytics/income-by-source-over-time endpoint
- add get_income_by_source_over_time to AnalysisService
- add net worth over time chart to dashboard
- add startup migration to seed Investment.prior_wealth_amount
- add _get_investment_prior_wealth_total to AnalysisService
- wire investment prior wealth recalculation into TransactionsService
- add recalculate_prior_wealth and get_total_prior_wealth to InvestmentsService
- add update_prior_wealth to InvestmentsRepository
- add prior_wealth_amount column to Investment model
- add startup seeding for categories and credentials migration
- add Credential model
- add Category model and table constant
- add error handling for balance setting in DataSources
- integrate bank balance repository and enhance data analysis with prior wealth rows
- initialize database schema on application startup
- enhance rule application and update queries in TaggingRulesService
- add bank balances KPI section to Dashboard
- add inline balance input to Data Sources bank rows
- add bankBalancesApi to frontend API service
- inject bank prior wealth into Sankey diagram
- clean up bank balance on credential disconnect
- recalculate bank balance after successful scrape
- add bank balance API routes (GET and POST)
- add BankBalanceService with prior wealth calculation
- add BankBalanceRepository with CRUD operations
- add BankBalance ORM model and table enum
- Implement transaction filtering and multi-select functionality
- add initial documentation for Finance Analysis Dashboard including commands, environment setup, architecture, and conventions
- Enable bulk tagging without requiring a category selection and refactor backend transaction repository to manage repository instances directly.
- Standardize transaction identification to `unique_id` (int), convert empty category/tag strings to `None`, and enhance credit card auto-tagging logic.
- Implement auto-tagging for credit card bills and refine transaction tagging updates across services and repositories.
- add methods to delete tagging rules by category or category and tag, and to update a rule's category for a specific tag.
- Add unique credit card accounts as tags and refactor tagging operations into a dedicated service.
- Generate default credentials programmatically and remove the static default YAML file.
- Introduce new analytics endpoints for net balance and income/expenses over time, and enrich the overview API with total income and expenses.
- Replace monthly income/outcome trend with net and cumulative balance trend, including backend refactoring and new frontend visualization.
- **backend**: set prior wealth date to earliest transaction date
- **dashboard**: show Prior Wealth as separate income source in Sankey diagram
- **transactions**: improve delete UX with custom modal and fix backend
- implement dynamic prior wealth offset tracking
- **frontend**: add Investments filter to transactions page
- implement auto-tagging on scrape and single rule application
- migrate tagging rules and remove deprecated features
- **budget**: auto-create rules for unmatched tags in project budget
- add option to apply rules to tagged data
- **budget**: add split parents support to budget API and views
- **budget**: add 'Only Untagged' filter to TransactionsTable
- **backend**: standardize categories and tags to title case
- **frontend**: consolidate Savings category into Investments in UI
- **backend**: exclude pending refund transactions from budget calculations
- **frontend**: add select all tags support in budget rule modal
- **refunds**: implement unlink refund functionality and improve UX
- improve refund UX with status icons and sync to budget views
- **frontend**: add refunds tracking tab to transactions page
- **fullstack**: enrich pending refunds with transaction details
- **frontend**: add LinkRefundModal for linking refund transactions
- **frontend**: add PendingRefundsSection to budget view
- **frontend**: add pending refund action buttons to transaction table
- **frontend**: add pendingRefundsApi with TypeScript types
- **budget**: add pending refunds summary to monthly analysis
- **routes**: add pending refunds API endpoints
- **service**: add PendingRefundsService with tests
- **repo**: add PendingRefundsRepository with tests
- **models**: add PendingRefund and RefundLink tables for refund linking
- Enhance scraping widget with detailed status, last scrape dates, and error messages, and add a date formatting utility.
- **testing**: Add dummy scraper toggle for dev/test (#15)
- **frontend**: create reusable TransactionsTable component
- Enable editing and splitting transactions directly within monthly and project budget views.
- add workflow for closing git worktrees and cleaning up local references
- **budget**: add sortable and filterable transactions table (#14)
- add multi-session-dev skill
- add dynamic environment config and setup workflows
- added an long term token to keyring, added update credentials method
- added a new sankey chart to visualize cash flow.
- display salary and other income separately in the dashboard trend chart.
- Enhance transaction displays with account and provider details, refine manual source checks, and strengthen analytics date parsing.
- Format backend transaction dates to YYYY-MM-DD and reduce frontend date column width.
- Implement filtering to display only untagged transactions in the transactions table.
- Add API endpoint and UI for updating category icons.
- Add rule editing functionality, rule name field, and success messages to the rule manager.
- **backend**: new error type for already existing entities
- Implement global exception handling with custom exceptions, simplifying route error management and documenting the new workflow.
- **savings_investments**: implement savings and investments page
- **investments_component**: add investment management UI component
- **service**: implement investment management service
- **naming_conventions**: add investment and interest rate enums
- **categories**: add category icons for better visualization
- **transactions_service**: support manual investment transactions
- **transactions_service**: add support for filtering transactions by tag
- **investments_repository**: implement investment tracking repository
- **naming_conventions**: add investments tracking table definitions
- **transactions_service**: support manual investment transactions
- **transactions_repository**: add manual investment transaction support
- **naming_conventions**: add manual investment transactions table name
- **overview_components**: enhance net worth visualization with new service
- **overview_components**: add overview components for financial metrics
- **tagging_components**: add delete transaction functionality
- **transactions_repository**: add delete transaction by ID functionality
- **transactions_service**: support cash transactions in service
- **tagging_components**: add cash option to transaction types
- **scraping**: add start_date field for scraping history
- scraping dates are now set automatically to 1 year if it is first time scraping and one week prior to last successful scrape otherwise.
- **ui**: enhance data tagging and editing interface
- **tagging_components**: add category icon selection feature
- **tagging_service**: add methods for category icon management
- **tagging_repository**: add category icon management methods
- **data_scraping**: enhance data scraping UI and logic
- **budget_overview**: add delay for user feedback messages
- **tagging_components**: add new transaction creation dialog
- **streamlit**: add session state clearing function
- **transactions_service**: add method for cash transaction addition
- **transactions_repository**: enhance cash transaction handling
- **scrapers**: integrate TransactionsRepository for data saving
- **transactions_repository**: add support for cash transactions
- **naming_conventions**: add cash transaction enums
- **transactions_repository**: add update_with_query method
- **transactions_service**: add provider retrieval methods
- **data_scraping_components**: enhance daily scraping summary display
- **scraping_history**: implement repository for scraping history
- **tagging**: add transactions tagging component
- **transactions_tagging**: add transaction tagging component
- **budget_overview**: add project transactions section
- **rule_based_tagging_components**: integrate rule-based tagging for transactions
- **rule_based_tagging_components**: improve transaction filtering interface
- **rule_based_tagging_components**: enhance operator selection logic
- **rule_based_tagging_components**: enhance rule editing interface
- **tagging_service**: enhance bulk tagging interface
- **tagging_service**: add bulk tag removal functionality
- **tagging_service**: enhance transaction tagging interface
- **tagging_service**: implement rule-based tagging system
- **transactions_service**: add account number filter for transactions
- **tagging_components**: add transaction display by description
- **transactions_service**: add method to get transactions by description
- **transactions_repository**: add method to filter transactions by description
- **income_outcome_analysis**: enhance financial metrics visualization
- **transactions_service**: add KPI calculation method
- **income_outcome_analysis**: add IncomeOutcomeAnalysisComponent for financial data visualization
- **naming_conventions**: introduce new enums for savings, investments, income, and liabilities categories
- **tagging_components**: enhance auto tagger functionality with ID-based updates and deletions
- **budget_service**: implement unique rule name validation for budget rules
- **budget_overview**: enhance expandable raw data with editable row selection
- **naming_conventions**: add credit card and bank provider lists
- **tagging_components**: add protected category-tag pairs and enhance delete logic
- **tagging_service**: implement nullify_category method across repositories
- **tagging_service**: add update_category_for_tag method across repositories
- **tagging_service**: add nullify_category_and_tag methods for transactions and splits
- **data_scraping**: enhance 2FA handling and session state management
- **service**: add method for retrieving table data for analysis
- **service**: integrate TransactionsService into scraping and tagging logic
- enhance manually tagging component with split transaction cancellation and update functionality
- implement split transactions functionality with repository and service layers
- update time period labels in income_outcome_analysis due to old format deprecation in pandas
- standardize error handling across scrapers with new error types and improved logging
- refactor credential handling in renewLongTermToken for improved clarity
- add dummy transaction generation scripts for testing and scraping functionality
- enhance error handling in scrapers with specific exceptions and improved logging
- add new scrapers for various banks and credit card providers
- add credentials management components for Streamlit interface, and improved password storage security by using keyring
- refactor overview.py to integrate DataScrapingComponent for improved data scraping flow
- implement data scraping components and services for financial data retrieval
- add DummyTFAScraper for handling 2FA data scraping with dummy credentials. used for tests.
- add get_latest_data_date method to retrieve the most recent transaction date across all tables
- add update_raw_data_by_rules method to apply automatic tagging to untagged transactions
- add dummy_tfa.js for generating fake transaction data and handling OTP retrieval
- add CredentialsRepository and CredentialsService for managing and accessing credentials
- add TransactionsService for managing transaction data retrieval and updates
- add TransactionsRepository and ServiceRepository for managing transaction data and tagging
- integrate AutomaticTaggerComponent and ManuallyTaggingComponent into tagging interface
- add AutomaticTaggerComponent for managing auto tagging rules and enhancing manual tagging functionality
- implement AutomaticTaggerService for managing auto tagging rules and retrieving transactions without rules
- implement categories and tags management system

### Fix

- **frontend**: remove max-width constraint from insurance pages
- **frontend**: resolve all ESLint and TypeScript build errors
- **ci**: track package-lock.json for reproducible CI builds
- **data-sources**: RTL-safe close button and Escape key support
- **i18n**: translate insurance card labels and add p2pLending type
- **i18n**: translate investment type badges on cards
- translate scraping periods, rule builder, budget month nav
- complete i18n coverage — RTL alignment, dates, providers, tooltips
- resolve pandas list comparison bug in update_project and split expansion type mismatch
- **analysis**: exclude insurance transactions from KPI calculations
- **tests**: update scraping service patches for create_adapter factory
- **scrapers**: convert UTC timestamps to Israel timezone for correct dates
- add one-time script to fix onezero/isracard date bug and remove duplicates
- **tagging**: add missing TransactionsTableFields import
- **scraper**: improve OneZero API error messages for resultData failures
- **scraper**: cast API amount values to float before negation
- **transactions**: handle None account_number in get_unique_accounts_tags
- **scraper**: resolve import collision between root scraper and backend.scraper
- **scraper**: align ProviderConfig field names with design spec
- **investments**: end balance history chart at last transaction date for closed investments
- **ui**: fix RTL formatting of net worth MoM delta badge
- **ui**: display actual cash balances in dashboard header
- **ui**: rewrite SemiGauge using stroke-dasharray for reliable rendering
- **ui**: fix dashboard budget gauge NaN and transactions API error
- replace SPA catch-all route with 404 exception handler
- insert new tagging rule conditions at the top instead of bottom
- use unique_id instead of id in tagging rule conflict detection
- arrow keys moving 2 steps in SelectDropdown
- allow multiple conditions on rule create and filter taken tags
- use envelope dropdown in TransactionEditorModal for cash transactions
- invalidate cash-balances query when transactions are added/updated
- correct source table name checks in update_transaction
- correct repository method names in TransactionsService
- correct typo in INVESTMENTS_CATEGORY constant name
- improve tagging rules UX and fix KPI calculations
- use correct paths frontmatter syntax in rule files
- resolve NameError in get_net_worth_over_time breaking dashboard chart
- update keyring key format to use underscores instead of colons
- wire investment prior wealth into Sankey and net-worth-over-time in AnalysisService
- remove spurious KeyError handler in recalculate_prior_wealth
- add rowcount check to update_prior_wealth, fix test imports
- update all tests for DB-backed tagging and credentials repos
- **tests**: fix 13 failing model and tagging rules service tests
- Adjust credit card transaction date offset by one day and use fuzzy amount matching to improve reconciliation.
- Update income and expense calculations to properly account for liabilities and exclude credit card transactions.
- **budget**: ensure all transactions are visible in project budget view
- **budget**: fix zero totals in project budget
- **budget**: include type column and exclude split_parent from all calculations
- **budget**: exclude split_parent transactions from amount calculations
- **frontend**: improve Link Refund modal with enriched transaction data and better search
- **backend**: apply enriched details to pending refunds list
- **backend**: include unique_id and source in budget analysis transactions
- **frontend**: handle undefined unique_id in pending refund mutation
- **frontend**: remove unused imports in ScrapingWidget
- **frontend**: fix TypeScript type-only imports in refund linking components
- Add trailing slashes to `/transactions` GET and POST API paths.
- Correctly filter child transactions by service by matching repository names instead of direct source string comparison.
- Use `SplitTransactionsTableFields` enum for accessing split transaction fields and add 'source' field to the enum.
- fixed env setup workflow to include venv creation and activation
- Import `loadEnv` from Vite in configuration.
- fixed bug in tagging rules service
- fixed service names in naming conventions
- **backend.repositories**: fixed credentials repo issues with loading password from keyring
- all plots in dashboard are now complient with the selected dates
- minor changes to prevent modifying a copy of pandas df which emits many warning in the console
- convert transactions time column to datetime in repo level function
- **transactions_repository**: return result of add_transaction call
- **transactions_repository**: add manual investments to fetched data in `get_table` with `service=None`
- **transactions_repository**: ensure max_id is an integer
- **scrapers**: correct status assignment logic in data retrieval
- **tagging_rules_service**: handle null values in category and tag
- **transactions_repository**: fixed ID duplication handling
- **transactions_repository**: validate update query format
- **tagging_rules_service**: improve update query conditions
- **transactions_repository**: fixed rowcount retrieval
- **tagging_rules_service**: fixed parameter handling in update query
- **budget_overview**: fixed incorrect function calls.
- **scraping_history_repository**: fixed incorrect pandas dataframe function use.
- **widgets**: handle non-string date values in date parsing
- **scraping_history**: remove composite primary key definition
- **scrapers**: move history recording to finally block
- **data_scraping_components**: update default start date for scraping
- **split_transactions_service**: allow tolerance for floating point errors
- **transactions_repository**: change ID type to string
- **rule_based_tagging_components**: wrong condition parsing
- **tagging_components**: handle empty transaction names
- **naming_conventions**: correct formatting of provider names in lists
- **tagging_components**: clear filter cache on save and enhance button logic

### Refactor

- **settings**: convert popup to centered modal with sliding language toggle
- replace hardcoded service/table name strings with enum constants
- **transactions**: add semantic query methods for cashflow and itemized views
- **transactions**: move base column names to model and generalize extra field mapping
- **adapter**: add create_adapter factory function
- **adapter**: extract InsuranceScraperAdapter subclass from generic adapter
- **scraper**: source LoginFields from scraper framework PROVIDER_CONFIGS
- **scraper**: update ScrapingService to use asyncio adapter
- **investments**: unify card data source for open and closed investments
- **ui**: move demo mode toggle from header into sidebar
- **ui**: condense net worth header into single row of KPI cards
- rename test mode to demo mode in frontend
- rename test mode to demo mode in backend routes and services
- rename AppConfig test mode to demo mode
- replace all native selects with SelectDropdown component
- standardize cash transaction provider field to always be 'CASH'
- simplify bulk account editing to account only
- remove description field from bulk account editing
- separate bulk account editing into dedicated button
- use CashBalanceService for cash prior wealth in Sankey
- remove deprecated sync_prior_wealth_offset from cash transaction flows
- enhance net balance overview calculation and update tests for accuracy
- update constants usage and fix service method names
- auto-generate rule names from category and tag
- fix KPI gaps with transaction-based investments and liability expenses
- remove unused service functions and fix credentials routes to use service
- consolidate prior wealth calculations in get_net_worth_over_time method
- update calculations to include absolute values and all investments in prior wealth totals
- simplify analytics API by removing date range parameters from methods
- remove date filtering from analytics API and service methods for simplified overview
- add exclude_services to get_table and use it in AnalysisService
- fix circular import risk and direct-query recalculate_prior_wealth in InvestmentsService
- update all consumers to pass db session to CredentialsService/Repository
- update CredentialsService to use DB-backed CredentialsRepository
- update CategoriesTagsService to use DB-backed TaggingRepository
- rewrite CredentialsRepository from YAML/singleton to DB storage
- rewrite TaggingRepository from YAML to DB storage
- replace raw SQL with SQLAlchemy ORM throughout backend
- **tests**: update testing standards and fixture architecture in documentation
- **tests**: move test_text_utils.py into utils/ directory
- **tests**: split test_models.py into per-model files in models/ dir
- replace hardcoded "Credit Cards" with CREDIT_CARDS constant in categories and budget service
- remove overwrite option from RuleManager and update applyRules mutation
- refactor constants and naming conventions
- refactored API routes and services for budget, credentials, investments, and transactions
- centralize protected category definitions and refactor `delete_category` to use the new `PROTECTED_CATEGORIES` constant.
- Centralize category saving logic, automatically create "Credit Cards" category if missing, and improve account tag formatting.
- simplify transactions repository and analysis service
- **transactions**: minor service and UI improvements
- rename desc column to description throughout codebase
- **services**: update analysis and transactions services for Savings consolidation
- **naming**: consolidate Savings into Investments in naming conventions and resources
- remove unused imports across backend files
- Remove unused `Optional`, `Mapped`, `mapped_column`, and `Text` imports from the transaction model.
- simplify `get_db_session` generator by directly yielding `get_db()`.
- **frontend**: unify transaction tables in budget and transactions pages
- **backend**: migrate to sqlalchemy orm and fix frontend service names
- **scrapers**: integrated the scrapers in the new backend architecture. enabling async scraping, parallel scraping, better status checks of scrapers and more.
- changed imports from fad (legacy code) to backend
- **backend**: credentials repo now raises `EntityNotFoundException` when requesting unexisting account
- copied the scraper directory from fad to backend
- Consolidate category and tag management logic into TaggingRepository and introduce new resource files.
- imports fixups
- better exceptions handling
- budget page is now working properly
- first iteration of the fullstack refactor
- complete refactor for proper backend and frontend app (migrating from streamlit)
- **overview**: enhance chart display and remove unused method
- **investments_repository**: streamline investment management methods
- **service**: rename method for clarity and combine data sources
- **scraper**: deleted utils module, and moved functionalities into the base Scraper class
- **scraper**: deleted two_fa.py module since it is no longer in use
- **__init__**: remove TwoFAHandler from exports
- **transactions_repository**: remove unused transaction type column
- **budget_service**: simplify data retrieval for analysis
- **data_scraping**: update button label and remove title
- **tagging_components**: rename TransactionsTaggingComponent to TransactionsTaggingAndEditingComponent
- **widgets**: add return type annotation to filter_df method
- **tagging_components**: remove redundant session state clearing
- **data_scraping_components**: enhance data selection process
- **widgets**: improve DataFrame handling in session state
- **scrapers**: enhance logging and increase timeout duration
- **tagging_rules_repository**: improve JSON handling for conditions
- **tagging_rules_service**: enhance rule retrieval and application
- **tagging_components**: streamline tagging rules service usage
- **data_scraping_service**: simplify data pulling methods
- **transactions_repository**: enhance unique ID handling
- **utils**: improve date formatting in DataFrame conversion
- **settings**: simplify settings UI layout
- **tagging_components**: rename tagging.py to cat_and_tags.py
- **tagging_components**: improve transaction tagging UI labels
- added new pages and updated app layout
- **transactions_service**: clean up and optimize methods
- **tagging_components**: improve transaction editing interface
- **tagging_components**: enhance filter display logic
- **tagging_rules_service**: remove unused RuleEngine class
- **data_scraping_components**: update multiselect to pills
- **tagging_components**: improve button layout for rule actions
- **tagging_rules_service**: simplify rule application logic
- **transactions_repository**: enhance get_table method
- **tagging_components**: simplify rule rendering and management
- **tagging_rules_service**: simplify rule application method
- **tagging_rules_service**: simplify rule methods and parameters
- **tagging_rules_repository**: simplify rule handling
- **naming_conventions**: remove unused AutoTaggerTableFields enum
- **scraping_history_repository**: rename LAST_SCRAPED to DATE
- **transactions_repository**: enhance service parameter handling
- **transactions_service**: move untagged transactions logic
- **tagging_repository**: remove auto tagger repository class
- **tagging**: simplify tagging UI and remove unused components
- **budget_overview**: integrated changes from tagging_components and pandas filters widgets.
- **tagging_components**: completely refactored the tagging UI
- **transactions_service**: simplify tagging methods and add service retrieval
- **tagging_rules_service**: improve method signatures and logic
- **naming_conventions**: add service constant to Enum
- **widgets**: update widget key generation logic
- **split_transactions_repository**: remove service parameter from transaction methods
- **split_transactions_repository**: remove service parameter from get_data
- **transactions_repository**: allow optional service parameter
- **split_transactions_repository**: remove unused service parameter
- **budget_overview**: replace rule-based tagger with transactions tagger
- **tagging_components**: update import path for tagging component
- **tagging_rules_repository**: simplify rule data access
- **tagging_rules_service**: simplify rule management methods
- **tagging_rules_repository**: streamline rule application logic
- **budget_service**: simplify monthly rules retrieval
- **tagging_rules_repository**: improve database query handling
- **tagging_service**: replace automatic tagging service with rules-based system
- **tagging_service**: improve filtering of transactions
- **plotting**: update terminology in pie chart titles
- **income_outcome_analysis**: streamline data analysis with IncomeOutcomeAnalysisComponent
- **todos**: clean up TODO comments across multiple files
- **tagging_components**: update tagging methods for improved clarity
- **credentials_repository**: simplify credentials management
- **budget_service**: streamline budget rule management
- **income_outcome_analysis**: improve plot rendering with keys
- **service**: replace transactions repository with service
- **service**: enhance transaction analysis with splits
- **transactions_repository**: simplify transaction data access
- **settings**: updated to the new credentials ui methods.
- **credentials**: streamline credential management logic
- **tagging**: simplify access to categories and tags
- **service**: replace tagging repository with categories tags service
- **tagging**: reorganize tagging logic and file management
- **service**: replace TransactionsService with TransactionsRepository
- **components**: reorganize imports for clarity
- update BudgetRepository initialization to accept external database connection and remove redundant delete_project method
- streamline service initialization by removing direct database connection dependencies in components, and reorganized layers interactions to implement: data <-> logic <-> ui interactions only.
- update import statements and change return type of get_bank_account_details method to tuple
- deprecated "get_table" method from "data_access" module, instead we use the repositories to get the needed tables.
- update an import statement for get_db_connection to use data_access module
- remove unnecessary spaces in import statements for consistency
- reorganize import statements across multiple files for improved clarity and consistency
- clean up data.py by removing unused imports and functions for improved maintainability
- update references from TagsTableFields to AutoTaggerTableFields in data.py
- rename TagsTableFields to AutoTaggerTableFields and update related methods for auto tagging functionality
- rename TagsTableFields to AutoTaggerTableFields and update related constants
- refactoring the budget management related code, separating concerns and making the code more modular and easier for testing.
- refactoring the budget management related code, separating concerns and making the code more modular and easier for testing.

## v1.0.0 (2025-04-19)

### Feat

- implement app deployment process
- test update .nsi file
- test update .nsi file
- test update .nsi file
- testing version release
- **budget_management**: added an option to see raw data of each rule's associated expenses
- **budget_management, utils.budget_management**: added project budget feature. the user can now set a budget for a project which might spread over long period of time and should not be included in the monthly budget management.
- **budget_management, utils.budget_management**: a new page for budget management which allows the user to add, edit and delete budget rules of different months.
- **data, naming_conventions**: added a new table for budget management feature
- **app.overview**: made the wide page mode the default of the app layout
- **app.utils.widgets**: added an option for last month/year in the PandasFilterWidgets class and made the object itself persist in memory to improve the selections state persistent over different app usages
- **onezero**: onezero scraper now support fetching a new long term token when the current one is not valid. improved the scraping flow.
- **exceptions**: added a new model for custom exceptions
- **naming_conventions**: added a new enum class for service names (credit_card, bank, etc.)
- **app.overview**: added a spinner to visualize progress in data fetching
- **app.income_outcome_analysis, app.utils**: added expenses analysis by categories. the user can now view their expenses analysis by categories in total and over periods of time (months and years) to gain some insights over their expenses.

### Fix

- testing commitizen pipelines
- tfixed pipeline
- updated changelog file
- solved redundant pipelines executions
- solved redundant pipelines executions
- solved redundant pipelines executions
- solved redundant pipelines executions
- test bump
- test bump
- test no bump
- test no bump
- test no bump
- test no bump
- version fix
- version fix
- version fix
- **app.utils.tagging**: fixed bug in adding new category due to missmatch between widget output and saved values
- **app.utils.plotting**: fixed empty data handling to plot empty figures
- **app.pages.income_outcome_analysis**: added keys to streamlit components that where missing keys
- **app.utils.data**: fixed incorrect col name of budget rules, `tag` to `tags`. changed hardcoded strings to to enum values
- **app.utils.budget_management**: fixed hard coded strings in sql queries
- **data**: added missing columns to the database transactions tables
- **data**: fixed latest date fetching when there is no data at all
- **data**: fixed data.db file creation in case it doesn't exist.
- fixed wrong paths handling
- **app.utils.data**: fixed file not found when credentials file hasn't created yet. now it creates a file if it doesn't exists
- **app.utils.credentials**: fixed file not found when credentials file hasn't created yet. now it creates a file if it doesn't exists
- **app.utils.data, app.overview**: fixed the all data pull feature to work properly with 2fa scrapers classes as well.
- **scrapers**: fixed 2fa handling by making sure that the process is not hanged due to stdin and stdout. enabled the 'cancel' feature to interrupt the data fetching process.
- **scrapers**: fixed error handling of the js scripts
- **overview, main**: fixed the new paging layout
- **app.utils.tagging**: fixed a bug in fetching new bank account data for auto tagger rules
- **scraper**: fixed the 2fa issue where the tread where hanged due to unclosed stdin stream.
- **scrapers, app.utils, scraper.utils**: fixed 2fa scraping
- **scraper**: fixed a bug of removing duplicated rows
- **scraper.utils**: fixed a bug regarding one zero transaction date format.
- **app.tagging**: fixed an sql query bug
- **app.tagging**: fixed a sql text bracket misplace.
- **app.pages.tags**: fix an initialization table bug. perf(app.pages.tags): added a new function to pull new transactions descriptions for tagging.

### Refactor

- **scraper.scrapers**: added a print for failed scraping to ease the debugging process.
- **tests.test_app**: updated function name after refactoring.
- **app.budget_management**: minor changes to improve the UX
- **budget_management**: improvements to the code structure and readability
- **tagging**: changed the reformat of tags and categories. ';' is not a valid character in them from now.
- **budget_management**: added docstrings and made the database calls less repetitive by reading it once per rerun.
- **budget_management**: added more verifications on user input, refactor the module to use naming conventions. project expenses are now not included in the monthly budget management
- **utils.budget_management**: minor changes
- **app.utils.tagging**: changed the buttons view of the new category and reallocate tags
- **app.overview**: reordered the pages in the sidebar for future app UI design
- **app.utils.widgets**: changed the buttons type in the date selection widgets
- **analysis**: deprecated unused files
- **app.utils**: break the utils module into a dir of utils containing modules for each utility type
- **app.utils**: improved error handling and UX
- **scraper.scrapers**: enhanced error handling to be more informative
- fixed the run.sh file
- removed some printing for solved debugging
- **app.utils**: deleted redundant prints
- **scraper**: refactored the 2fa scraping method of one zero
- **scraper**: added functions and classes to __all__ in the init file
- **categories**: added new categories and tags
- **utils, overview**: improved data scraping code to enable retrieving a new OTP when the current one is invalid
- **utils**: improved tagging UI and stability
- **naming_conventions**: moved the naming_conventions.py module into the app dir
- **app.tagging**: removed some redundant code that was used for debugging
- **tagging, utils**: minor changes to improve stability of the app.
- **tagging**: moved the tagging related code to the utils module. improved the UX of the tagging system to be more restricted and more resilient to user errors.
- **tagging**: functions renaming, added type hints, fixed sql bugs and improved the overall UX of the tagging interface.
- **categories**: all categories and tags are now formated to title format.
- **naming_conventions**: added more categories to non expenses categories
- **app.income_outcome_analysis**: visualization utils functions renaming
- **categories**: added some new categories and tags
- **utils**: added a new visualization function and minor improvements to existing code
- **app.tagging**: minor changes to improve code readability and performance
- **income_outcome_analysis, utils**: minor UX improvements.
- **app.naming_conventions**: as part of the tagging UX improvement added new columns names for the tags table
- **app.income_outcome_analysis**: removed a done TODO and changed the order of the figures.
- **tagging**: gathered all tagging related pages into a single page with tabs to handle tags editing, auto tagger and raw tagged data editing. made some improvements in the UX to make it more user-friendly (ordered categories and tags for example), and added TODOs for future work.
- **scraper**: combined all the scrapers classes into a single module to easily maintain the code.
- **app.utils**: minor changes to improve readability
- **tags**: moved the categories.yaml file into the app package
- **scraper**: refactored the scraper package to clean the code and remove code duplications. fix(scraper): fixed bugs in the scraper package.

### Perf

- **utils, income_outcome_analysis, naming_conventions**: seperated the expenses from income when displaying the data analysis.
- **utils**: update_db_table now return immediately if no data is edited, and expenses plots now doesn't consider "Other: No tag" tagging, and rounds the visualized numbers in the figures to 2 decimal points.
- **app.expensses_raw_data, app.utils**: improved the data table filtering mechanism. you can now filter the data by date and amount range, and the filters widgets are presented as a column aside the data table instead in the sidebar.
- **app.tags**: transactions database is now updated with the tag and categories selected for them. perf(app.expenses_raw_data): added a new filter method to help maintain the database edditing.
- **naming_conventions**: moved the module to the fad package from fad.app. added enums classes for the tables names and their columns names. perf(app.utils): added new utils top get the app sql connection and the categories and tags dictionary (from the yaml file)
