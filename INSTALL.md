# Krish Real Estate – Sales Tracker · Installation Guide

This guide covers three ways to run the app, then the first-time setup:

| Option | Best for | Phones can use it… |
|---|---|---|
| **A. Office PC (Windows)** | Trying it out / small office | only on the office Wi‑Fi |
| **B. Online server (Azure / VPS)** | Real use by the sales team in the field, portal & payment integrations | from anywhere |
| **C. Demo page only** | Showing the features to someone | – (no real data) |

---

## Option A – Install on a Windows PC

### 1. Install Node.js (one time)
1. Open **https://nodejs.org** and download the **LTS** version (22 or newer).
2. Run the installer → keep clicking **Next** → **Install** → **Finish**.
3. Check it: open **Command Prompt** and type `node --version` → it should show `v22…` or higher.

### 2. Copy the app
Copy the whole **KrishRealEstate** folder to the PC, for example to `C:\KrishRealEstate`.
(Do not copy the `data` folder from another PC unless you want to move existing customers.)

### 3. Start it
Double-click **`start-app.bat`** in the folder.
- The first time it installs what it needs (about 1 minute, needs internet).
- Keep the black window open – closing it stops the app.

Open **http://localhost:3000/staff/** in Chrome or Edge for the staff app (admin & sales).
The public customer website is **http://localhost:3000/**.

> If port 3000 is already used on the PC, open Command Prompt in the folder and run
> `set PORT=3100 && start-app.bat`, then use http://localhost:3100.

### 4. Let phones on the office Wi‑Fi connect
1. When Windows asks **"Allow Node.js to communicate on private networks"**, click **Allow**.
   (If you missed it, run Command Prompt **as administrator** and type:
   `netsh advfirewall firewall add rule name="Krish CRM" dir=in action=allow protocol=TCP localport=3000`)
2. Find the PC's address: in Command Prompt type `ipconfig` and note the **IPv4 Address** (e.g. `192.168.29.59`).
3. On the phone (same Wi‑Fi) open **http://192.168.29.59:3000**.

### 5. Start automatically when the PC switches on (optional)
1. Right-click `start-app.bat` → **Create shortcut**.
2. Press **Win + R**, type `shell:startup`, press Enter.
3. Move the shortcut into the folder that opens.

---

## Option B – Put it online (recommended for daily use)

Needed so sales people can use it outside the office, and so **99acres, MagicBricks, Facebook, Instagram, Razorpay and
Exotel** can send leads, payments and calls to the app. The address **must be https**.

### Azure App Service (Linux)
1. Create a **Web App**: Runtime **Node 22 LTS**, Linux, plan **B1** or higher.
2. **Configuration → Application settings**, add:
   | Name | Value |
   |---|---|
   | `DATA_DIR` | `/home/data` (kept safe across restarts) |
   | `COOKIE_SECURE` | `1` |
   | `SESSION_SECRET` | a long random text (e.g. 64 random characters) |

   (Azure sets `PORT` automatically – the app uses it.)
3. **Configuration → General settings → Startup command**: `npm start`
4. Deploy the folder (without `node_modules`, `data`, `backups`) using VS Code's Azure extension or
   `az webapp up --runtime "NODE:22-lts"` from the folder.
5. Optional: add your own domain (e.g. `crm.krishrealestate.in`) with a free managed certificate.

### Any Linux VPS (DigitalOcean, AWS Lightsail, Hostinger…)
```bash
# Ubuntu 22.04+
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
sudo mkdir -p /opt/krish && sudo chown $USER /opt/krish   # copy the app folder here
cd /opt/krish && npm install --omit=dev
sudo npm install -g pm2 && COOKIE_SECURE=1 PORT=3000 pm2 start "npm start" --name krish && pm2 save && pm2 startup
# HTTPS: install Caddy and point your domain to the server
sudo apt install -y caddy && echo "crm.krishrealestate.in { reverse_proxy localhost:3000 }" | sudo tee /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

After it is online, log in as admin → **☰ More → 🔌 Integrations** → enter the **Public https address** at the bottom.
All lead links, payment links and webhook URLs update automatically.

### Vercel + Turso (currently live at https://krish-realestate-app.vercel.app)
Vercel does not keep files, so the database lives in **Turso** (free tier). The app switches to it automatically when
`TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are set.
1. Vercel project → **Storage → Create Database → Turso** → connect it to the project (Production).
2. Project **Settings → Environment Variables**: `SESSION_SECRET` (long random text) and `COOKIE_SECURE` = `1`.
3. Deploy from the app folder: `npx.cmd vercel deploy --prod` (or push to GitHub if the repo is connected).
Note: Vercel's free Hobby plan is for non-commercial use – use **Vercel Pro** for the business. Turso has its own
backups; you can also export from the Turso dashboard.

---

## First-time setup (both options)

1. **Create the admin account** – the first screen asks for your name, **mobile number** (your login) and a password.
2. **Projects** (☰ More → 🏗️ Projects → ➕ Add project): name, locality, RERA no., possession, price range and
   **Basic rate (₹ per sq ft)**. Each project gets a unique logo automatically.
3. **Flats** (🏢 Flats → ➕ Add flats): tower name, floor range and one floor's layout (BHK, area sq ft, dimensions, facing).
4. **Team** (☰ More → 🧑‍💼 Team → ➕ Add sales person): first/last name, **mobile number** (their login) and a starting
   password. Share it privately – they can change it under Profile.
5. **Integrations** (☰ More → 🔌 Integrations) – only works once the app is online (Option B):
   - **99acres / MagicBricks / Housing.com**: click **⚙ Connect**, send the *Lead link* to your account manager and ask
     them to enable CRM / lead push. Show the platform's *tracking number* on your listings.
   - **Facebook / Instagram**: ➕ Add integration (one per platform/campaign → separate IDs). In Meta for Developers,
     subscribe the Page to *leadgen* with the *Lead link* as callback URL and the *Verify token*; paste a Page access token in ✏️ Edit.
   - **Website / QR codes / Google Ads**: use the *Property page* link.
   - **Use 🧪 Test lead** on each card to confirm it works.
6. **Payments** (Integrations → 💳 Payments). Until you choose a mode everything runs in safe **test mode**.
   - **Direct UPI – no fees** (recommended): get a free business UPI ID / QR (GPay for Business, PhonePe Business, Paytm
     for Business or your bank), enter it as *Your UPI ID* and pick **Direct UPI**. Customers pay straight into your account;
     when they submit the UTR, check your bank/UPI app and click **✅ Confirm paid** in Payments.
   - **Razorpay** (≈2% fee, auto-confirmed): Settings → API keys → paste *Key ID* and *Key secret*; add a webhook to
     `https://<your-address>/hooks/razorpay` (events: payment.captured, payment.failed, refund.processed) and paste its secret.
   - **Email (free)**: in a Gmail account turn on 2-Step Verification, create an App password
     (myaccount.google.com/apppasswords) and enter both under **📧 Email** — payment links are then emailed automatically.
7. **Call tracking**: with Exotel, enter SID, API key/token and your ExoPhone; set the *Call status webhook* on every
   tracking number. Without it, executives log each call result in the app (manual mode).
8. **Public website**: share `https://<your-address>/` with customers (ads, WhatsApp, visiting cards). Projects marked
   *active* with flats added appear there automatically with live availability. Every customer who registers appears
   in **Leads** with source *Customer portal – website sign-ups* and is auto-assigned to the admin.
9. **Testimonials** (☰ More → ⭐ Testimonials): the website starts with 8 *illustrative* stories (happy buyers, buyers
   helped with finance, owners cared for 10+ years), clearly labelled “Illustrative story”. Replace them with your real
   customers’ words – only with their permission – and set **Is this a real customer?** to *Real customer*; the label
   then changes to “✔ Verified homeowner”. Hide or delete any story you don’t want shown.

## Install on phones (like an app)

Staff install the **staff app** from `https://<your-address>/staff/`:

- **Android (Chrome)**: open the staff link → menu **⋮** → **Install app** / **Add to Home screen**.
- **iPhone (Safari)**: open the staff link → **Share** → **Add to Home Screen**.

It then opens full-screen with its own icon. Each sales person logs in with their own mobile number.
If a phone had the app installed before the public website was added, delete that icon and install again from `/staff/`.

## Backups – please do this regularly

- **Windows**: double-click **`backup-data.bat`** → a copy is saved in the `backups` folder (safe to run while the app is open).
  Copy that folder to Google Drive / OneDrive / a pen drive weekly.
- **Server**: `npm run backup` (schedule it daily with cron / Azure WebJob) and download the file.
- **Restore**: stop the app, replace `data\krish.db` with a backup file (rename it to `krish.db`), start again.

The database contains customers' personal and income details – keep backups private (DPDP Act).

## Updating to a new version

1. Run a backup.
2. Stop the app (close the black window / `pm2 stop krish`).
3. Replace the app files **but keep the `data` folder**.
4. Start again – the database is upgraded automatically.

## Try the demo without touching real data

- Double-click-free option: open **`demo-video\krish-real-estate-demo.html`** in any browser (works offline, also on phones).
- Full app with sample data: in Command Prompt in the folder run `set PORT=3101 && npm.cmd run demo`, then open
  http://localhost:3101/staff/ – admin `9000000001`, sales `9000000011`–`9000000015`, password `Demo@1234`
  (public site: http://localhost:3101/).
  Sample data is kept in `data\demo.db`, separate from real data.

## Troubleshooting

| Problem | Fix |
|---|---|
| `start-app.bat` says Node.js is not installed | Install Node.js LTS (step A1), then restart the PC |
| "address already in use" | Another program uses the port – start with `set PORT=3100 && start-app.bat` |
| Phone can't open the link | Same Wi‑Fi? Use the PC's IPv4 address; allow Node.js in Windows Firewall (step A4) |
| `npm` "running scripts is disabled" in PowerShell | Use `npm.cmd` instead of `npm`, or use `start-app.bat` |
| Page looks old after an update | Press **Ctrl + Shift + R** (phone: close and reopen the app) |
| Forgot admin password | Another admin can reset it (Team → 🔑). If you are the only admin, contact your IT person to reset it in the database |
| Leads from 99acres / Facebook not arriving | The app must be online with https; check ⚙ Connect link/token and 📜 Log on the integration card |
