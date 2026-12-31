# Krish Real Estate – Sales Tracker

A mobile-friendly web app to register every customer your sales team handles, track each step of their journey
(onboarding → project explained → floor plans → pricing → site visit → negotiation → booking) and give the admin
a live dashboard of what every sales person is actually doing.

It has two completely separate parts:

| Address | Who | What |
|---------|-----|------|
| `/` | Public / customers | Luxury website (“My mission: a home for everyone”) – live projects & availability, an interior **design gallery** (6 concepts), **land & plots**, **finance help + EMI calculator**, **homeowner stories**, **10+ years owner care**, home loans, legal, NRI & property-management services. Customers **create their own account**, save homes, book site visits and request services (including owner-care requests), then track their journey, advisor and payment links under **My account**. |
| `/staff/` | Admin & sales team | The internal sales tracker (dashboard, leads, flats, calls, integrations…). Customers can never reach it – separate login, cookie and API (`/c/api` vs `/api`). |

**One sign-in for everyone:** the **Sign in** button on the public website accepts staff and customer logins. Admin and
sales credentials open the staff dashboard directly. While signed in, the website shows **Open dashboard**, and the staff
app has a **🌐 Website** link, so there's no second login. Customers who sign in only ever get **My account**. Staff mobile
numbers cannot be used to create customer accounts.

**Every customer sign-up and request becomes a lead automatically** (integration *“Customer portal – website sign-ups”*,
ID `KRE-WEB-…`), is auto-assigned to the admin (who can reassign it to a sales person), and the request appears in the lead's timeline.
Site-visit requests also set the lead's next follow-up. An existing open lead with the same mobile number is reused (no duplicates).

## Run it

> **Step-by-step installation (PC, online server, phones, backups): see [INSTALL.md](INSTALL.md).**
> Quick start on Windows: install Node.js LTS, then double-click `start-app.bat`. Back up with `backup-data.bat`.

Requires **Node.js 22.13+** (uses the built-in SQLite – no database server needed).

```powershell
npm.cmd install
npm.cmd start            # real data  -> data\krish.db  (http://localhost:3000)
```

On first launch open `http://localhost:3000/staff/` and create the **admin account** (your mobile number + password).
Then go to **Team → Add sales person** for each of your 5 sales people and give them their initial password.
The public customer website is at `http://localhost:3000/`.

Try it with sample data first (separate `data\demo.db`, your real data is untouched):

```powershell
$env:PORT=3100; npm.cmd run demo
```
Demo logins (password `Demo@1234`): admin `9000000001`, sales `9000000011` – `9000000015`.
Delete `data\demo.db` to regenerate the demo.

## Use on mobile

* Same Wi‑Fi: open `http://<your-PC-IP>:3000/staff/` on the phone (allow Node through Windows Firewall).
* Install like an app: open `/staff/`, then Chrome (Android) → ⋮ → *Install app / Add to Home screen*; iPhone Safari → Share → *Add to Home Screen*.
  (If you installed it before the public website was added, remove the old icon and install again from `/staff/`.)
* For use from anywhere, host it (see below).

## How it works

| Who | Can do |
|-----|--------|
| **Sales person** (logs in with own mobile number) | Register customers (name, mobile, address, occupation, gender, nationality, income, budget, configuration, source…) – automatically assigned to them. See only their own customers. Log calls/WhatsApp/meetings/site visits, move stage forward (a note is mandatory as proof of work), schedule follow-ups, mark booked (unit + value) or lost (reason). |
| **Admin** | Dashboard & insights, all leads with filters, CSV export, reassign / reopen / delete leads, add / edit (name, mobile, email) / deactivate / delete sales users, reset passwords, activity feed, audit log, project list & “untouched” threshold settings. |

Accountability rules built in:
* Every action is time-stamped against the user who did it; the journey timeline can't be edited.
* Stages only move forward and need a description of what was discussed.
* A customer whose mobile number is already open with another sales person can't be re-registered (attempt is logged for the admin).
* Changing a user's mobile number, deactivating or resetting their password logs them out immediately.
* Deleting a user requires moving their leads to someone else; their history is kept.

## Dashboard insights

KPIs (new leads, bookings & value, lead→booking conversion, open pipeline, overdue follow-ups, untouched leads,
leads with no next step, interactions logged), auto-generated **insights** (best/worst lead source, biggest funnel leak,
under-performing or silent sales people, top performer, top lost reason, slowest stage, duplicate attempts),
a **sales team scorecard** (activities, site visits, bookings, win rate, overdue, untouched, *discipline score*, last active / last login),
needs-attention lists, funnel, daily trend, lead sources with bookings, lead aging, days spent per stage,
customer income / configuration / occupation / timeline / nationality / gender / project mix, lost reasons and activity mix.
Filter by period (7 days → all time) and by sales person.

## Projects

Admin → **Projects** lets you add each project with locality, address, RERA number, status, possession month, total units,
configurations, price range, amenities and description. Every project gets a **unique logo** (colour + symbol, auto-picked
from the name — e.g. "Greens" → leaf, "Lakeview" → lake, "Heights" → peaks); you can change it, but two projects can never
share the same logo. Logos appear on leads, the registration form, dashboard and reports.

Each project has its own page with an inventory ring (units sold / left), booked value, and the full dashboard
(funnel, scorecard, sources, trends…) filtered to that project. The main dashboard shows a swipeable project strip and
can be filtered by project. Admin can archive a project (hidden, history kept) or delete it permanently; if customers are
linked, a second confirmation is required — the project and its flats are removed while the leads and their history are kept.

**Brochures:** while adding or editing a project (or from the project page → 📄 Brochure) the admin can upload a brochure —
PDF, Word (.docx/.doc), PowerPoint (.pptx/.ppt), OpenDocument (.odt), RTF, text or an image, up to 20 MB. The first page is
turned into a cover picture in the admin's browser (PDF via the bundled pdf.js in `public/vendor/pdfjs`, Office/ODT files by
reading their XML; old binary .doc/.ppt get a branded cover) and an optional custom cover image can replace it. The website
shows the cover on the project card and in the project details with a **Download brochure** button. Downloading needs a
website account: guests get the sign-up / sign-in popup (pre-filled with that project) and the download starts once they are
signed in; shared download links also lead to that popup. Staff logins can always download. Each customer download is logged
on the customer's lead ("Downloaded the … brochure") and counted on the project page. Files are stored in the database in 512 KB chunks (uploads/downloads are chunked/streamed so they stay
within Vercel's request/response limits). Archived projects' brochures are not downloadable from the website.

## Property listings — sale, rent & lease (admin → ☰ More → 🏷️ Listings)

* Admin posts individual properties: **Land / Plot, Flat / Apartment, Villa / Independent house, Commercial, Farm land** for
  **sale, rent or lease** — title, price (sale price / monthly rent / lease amount), deposit, negotiable, area + unit
  (sq ft, sq yd, sq m, acre, guntha, cent), BHK, furnishing, facing, locality, available-from date, description, features,
  status (Available / Under offer / Sold-Rented out) and a "Show on the website" switch. Each listing gets a reference (`KRE-P0001`).
* **Up to 15 photos per property.** Pick many at once; they are resized in the browser (max 1600 px JPEG + a 480 px thumbnail)
  before upload, so phone photos upload quickly. Reorder with ◀ ▶, ★ makes a photo the cover, 🗑 deletes (tap twice).
* Owner / landlord name & phone, full address and internal notes are **private** — never sent to the website.
* The website shows a **"Properties for sale, rent & lease"** section (and a *Buy / Rent* menu link) with Buy / Rent / Lease and
  property-type filters. Tapping a property opens a photo gallery (arrows, thumbnails, keyboard ← →, swipe on phones), the
  details and an **Enquire** button; links like `/#/listing/1` open a property directly (🔗 Share).
* Enquiries use the normal request form (guests get a free account) and arrive as leads with the listing reference, price,
  locality and the visit preference in the journey. Hidden, closed or deleted listings and their photos are not public.

## Look & feel

Modern animated design: glass cards, animated gradient header, count-up numbers, animated charts and progress rings,
light/dark mode (🌙 button), styled scrollbars, scrollable panels (journey, alerts, activity feed, scorecard with sticky
first column), a scroll-progress bar and a back-to-top button. Animations switch off automatically if the device has
"reduce motion" enabled.

## Flats (bus-seat style map) & earnings

* **Projects** have a **basic rate (₹ per sq ft)**. Admin adds flats with **➕ Add flats** on the Flats page: tower name, floor range
  and the layout of one floor (configuration, area in sq ft, dimensions, facing per position). Flat numbers are floor + position
  (1201, 1202…; ground floor G01). Any flat can be edited, given a custom rate (e.g. floor-rise / corner premium), blocked or deleted.
  **📥 Import flats** (Projects page, admin) adds a ready-made flat list from `seed/flats/*.json` (e.g. *Mahendra Aarya*, 53 flats
  from the builder's possession letter) in one click, optionally removing all existing flats first (held/booked/paid flats are never removed).
* **Flats** page (sales & admin): pick project and tower, see every floor like seats in a bus booking site — green = available,
  amber = on hold, striped = booked, dark = blocked; your own customers' flats are outlined in gold. Filter by 2 BHK / 3 BHK / 4 BHK…
  or "only available". Tap a flat to see area, dimensions, facing, rate and list price (area × rate).
* Sales people can **hold** an available flat for one of their open customers for 48 hours (expires automatically), release it,
  and **book** it — booking now requires choosing the actual flat, and shows the discount vs list price as you type the amount.
  While a flat is on hold, **🏷️ Negotiate price** records the discounted / final quote agreed with the customer (enter the price
  or a discount %); it is shown against the list price, logged in the lead's journey, and pre-filled as the booking value.
  The negotiated price is cleared when the hold ends.
  Losing or reopening a customer frees the flat. Sales people only see customer names on their own holds/bookings.
* **Earnings — actual vs estimated** (dashboard and each project page): estimated = all flats at list price, actual = real booking
  amounts, % achieved, earned in the selected period, unsold stock value, discount vs list (overall, per project and per sales
  person), and a 12-month earnings chart.
* **💼 Your margin** (admin only — dashboard, project page and flat details): set per project how Krish earns (**commission %**,
  **fixed amount per flat** or **buy & resell** at a cost per sq ft) plus optional sales incentive % and other costs per flat
  (project page → 💼 Margin settings). Shows estimated margin (all flats at list), margin earned (booked flats at their real amount),
  still to earn, margin lost to discounts, margin per flat type and a monthly margin chart. Sales people never receive margin data.

## Lead integrations, payments & call tracking (admin → ☰ More → 🔌 Integrations)

* **One integration per platform / campaign**, each with its own **unique ID** (e.g. `KRE-FB-F9TB`), secret token, lead link,
  property-page tracking link and tracking phone number. Built-in types: 99acres, MagicBricks, Housing.com, NoBroker,
  Facebook Lead Ads, Instagram Lead Ads, Google Ads, website. Every new enquiry is auto-assigned to the admin, who can
  reassign it to a sales person,
  duplicates are matched to the existing open lead, and every lead shows "came from … · ID · campaign".
* **Lead link** `POST /hooks/lead/<ID>?token=…` accepts portal fields (SenderName/SenderMobile/QueryInfo…), generic JSON,
  Zapier/Make exports and Meta `field_data`. Facebook/Instagram webhooks are supported (verify token = integration token;
  add a Page access token to fetch lead details, and the app secret to verify signatures).
* **Property page** `/p/<ID>` — share on listings, ads, QR codes: customers enquire and can pay a booking token; the lead and
  payment are tagged with that platform.
* **Payments**: sales people send secure payment links (💳 Request payment). WhatsApp opens automatically with the
  message ready to send, and the link is emailed automatically (free, via Gmail) when the customer has an email address.
  Three modes: **Direct UPI (no fees)** — the link opens Google Pay / PhonePe / Paytm / any UPI app (QR code on desktop)
  with the amount filled in, the customer enters the UTR and the admin clicks **✅ Confirm paid**; **Razorpay** — Checkout +
  webhook `/hooks/razorpay` (signature verified, auto-confirmed); **Test mode**. Payments are matched to the
  customer, sales person and lead source.
* **Calls**: 📞 Tracked call on every customer. Manual mode records the outcome/duration/notes; Exotel mode bridges the call
  (recorded) and fills results automatically via `/hooks/call?token=…` (also works with Knowlarity/MyOperator style callbacks).
  Calls to a platform's tracking number are tagged with that platform; unknown callers become leads; missed calls alert the
  executive. The 📞 Calls page shows per-executive calls, connect rate, talk time, first-response time, never-called leads,
  missed calls not returned, recordings and inbound calls by source.
* Moving a deal forward requires the customer's registration (gender, nationality, occupation, address, income) to be complete.
* Platforms and Razorpay can only reach the app once it is hosted at a public **https** address (set it on the Integrations page).

## Delete all sales data (admin → ⚙️ Settings → ⚠️ Danger zone)

Starts the sales app fresh: permanently deletes all leads and their journey, calls, payments, integration lead logs and flat
holds/bookings (flats become available again; lead numbering restarts at #1). Projects, flats, brochures, team logins,
integrations, settings, website customer accounts, testimonials and the audit log are kept.
A backup is mandatory and offered in the same dialog: **⬇️ Download CSV backup** gives a ZIP with one CSV per data type
(leads, journey, calls, payments, flat holds & bookings, integration logs). The delete button unlocks only after the download
completes, and the server refuses the delete unless that backup was taken in the last 30 minutes, nothing changed since,
DELETE is typed and the admin password is re-entered. Both the backup and the delete are recorded in the audit log.

## Hosting & safety notes

* Put it behind **HTTPS** when exposed to the internet (e.g. Azure App Service, a VPS with Caddy/Nginx) and set `COOKIE_SECURE=1`.
* Configuration: `PORT` (default 3000), `DATA_DIR` / `DB_FILE` (database location), `SESSION_SECRET` (otherwise generated and stored in the DB).
* **Back up `data\krish.db` regularly** – it contains all customer data (personal and financial information; handle per DPDP Act obligations).
