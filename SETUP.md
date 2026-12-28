# Setting up the All Seazons store

About 30 minutes, once. You need: an email address, a card for the Anthropic account (AI labelling costs a few cents per photo), and access to the GitHub repository.

## 1. Create the database (Supabase, free)

1. Go to [supabase.com](https://supabase.com), sign up, and click **New project**.
   - Name: `allseazons`
   - Database password: make a strong one and save it somewhere safe.
   - Region: the closest one offered to Zambia.
2. When the project is ready, open **SQL Editor**, click **New query**, paste everything from [`supabase/schema-paste.sql`](supabase/schema-paste.sql) (the same rules as `schema.sql` with comments and spacing removed, so copying cannot break it) and click **Run**. You should see "Success".
3. Create your staff login: **Authentication → Users → Add user → Create new user**. Enter your email and a password, and tick **Auto Confirm User**.
4. Put yourself on the staff list: back in **SQL Editor**, run this with your own email:
   ```sql
   insert into staff (email, name, roles) values ('you@example.com', 'Your name', '{owner}');
   ```
5. Stop strangers from signing up: **Authentication → Sign In / Providers**, turn off **Allow new users to sign up**.
6. Everyone else is added from the staff app: **Settings → Team → Add a person**. Give them a short sign-in name (no email needed), a password, and their jobs: **Owner** (everything), **Stock** (photos, review, stock, boxes) or **Sales** (orders, shop sales, receipts). Switching someone off signs them out on every phone. **Settings → Who did what** shows every approval, price change, sale and order update with the person's name.
6. Click **Connect** at the top of the project (or open **Project Settings → API**) and copy two values: the **Project URL** and the **anon / publishable key**. Paste them into [`assets/js/config.js`](assets/js/config.js). (The anon key is meant to be public; the database rules protect your data.)

## 2. Naming toys

By default the staff app names toys **on the device** (Add toys → Naming → On this device): a small picture-matching model runs in the browser and picks the toy type (Teddy Bear, Toy Phone, Musical Book…), its main colour, category and age group. No key and no service to set up; the model (about 55 MB) downloads the first time and the browser keeps it. The toy types live in `assets/js/staff/recognise.js`.

### Optional: online AI naming (better with brands and characters)

1. Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey), sign in with a Google account and click **Create API key**. Copy it. The free tier needs no card; it allows a few photos a minute, and the staff app waits and retries when you upload many at once.
2. In Supabase open **Edge Functions → Deploy a new function → Via Editor**. Name it `label-toy`, replace the sample code with everything from [`supabase/functions/label-toy/index.ts`](supabase/functions/label-toy/index.ts) and click **Deploy**.
3. Open **Edge Functions → Secrets** and add a secret named `GEMINI_API_KEY` with the key you copied.

To use Claude instead (paid, better with brand names), add the secret `ANTHROPIC_API_KEY` with a key from [console.anthropic.com](https://console.anthropic.com) and leave `GEMINI_API_KEY` out. `LABEL_MODEL` picks a different model for either.

If labelling is not set up yet, uploads still work: toys arrive on the Review page as "Unnamed toy" for you to name.

### Or name the photos with Claude in chat instead

This uses your normal Claude account, so there is nothing to pay for per photo.

1. In your Claude project, send the toy photos in a chat and ask Claude to "make a Claude pack" (say the price if the whole batch has one).
2. Claude looks at each photo, names it, picks boys/girls/neutral, used/new, category and age, and sends back a `.zip` file (the photos plus `labels.csv`).
3. Download the `.zip`. In the staff app open **Add toys → Add a Claude pack** and pick it.
4. The frames are drawn and the toys land on **Review**, already named. Fix anything wrong and **Approve**.

You can also drop photos together with a `labels.csv` (columns `file,name,brand,audience,condition,category,age_range,description,price`). `price` can be left blank to use the price picked on the page. Claude makes packs with [`tools/make_pack.py`](tools/make_pack.py).

## 3. Put the website online (GitHub Pages)

The site is plain files, so GitHub Pages hosts it for free.

1. The files go in the `stuartchipango/AllSeazons` repository (this replaces the old Studio app).
2. In the repository open **Settings → Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. The shop is then at `https://stuartchipango.github.io/AllSeazons/` and the staff app at `https://stuartchipango.github.io/AllSeazons/staff/`.

## 4. Fill in your shop details

Sign in at the staff app and open **Settings**:

- **WhatsApp Business number**: orders are sent here.
- **Price tiers**: K50, K75, K100… whatever you use.
- **Towns**: the out-of-town list with each courier and its small, medium and large fee. At checkout the customer only sees a suggestion (the lowest fee plus packaging); whoever confirms the order picks the parcel size on the order card, which sets the real fee. A town with no fees shows "fee confirmed on WhatsApp". Delivery fees are passed on to the courier and never count as sales, in the Books or anywhere else.
- **Notes** for pickup, Yango and courier, and the banner at the top of the shop.
- **Staff**: add other staff here after creating their login (step 1.3).

## 5. Bring over the old stock (optional)

In the old Google Sheet, **File → Download → CSV** for the Toys tab. In the staff app open **Stock → Import CSV**. Available toys arrive on the Review page; add a photo to each and approve.

## 6. See where website visitors come from

Free, built in, no extra account. After running the latest `schema-paste.sql`, the shop counts each visit and where it came from: Facebook, WhatsApp, Instagram, TikTok, Google and other searches, posters and QR codes, other websites, or "Direct or unknown". It also counts what visitors did next: looked at a toy, tapped Buy, opened "My order", searched (the words and how many toys they found, never names or numbers), tapped WhatsApp, placed an order (with the order's real total).

- Open it from the **Website visitors today** tile on Home (owner only).
- **Use tracked links.** WhatsApp chats and status hide where a visitor came from, so they show as "Direct". On the Website visitors page, **Make a tracked link** gives links like `https://allseazons.shop/?src=wa-status` (WhatsApp status), `?src=fb` (Facebook posts), `?src=ig-bio` (Instagram bio), `?src=qr` (posters and the QR code at the shop). Add a promotion name to compare offers: `?src=fb&c=christmas`.
- Phones that sign in to the staff app are not counted, so your own checking does not show up. Change this under "What do these mean?" on that page.
- No names or numbers are stored. Rows older than 400 days are removed automatically.

## 7. Sale alerts: "Cha-ching!" on the staff phone

Every time a customer orders on the website, the staff phone shows **Cha-ching! New order K350** with the order code, name, toys and delivery, even when the app is closed. Tap it to open Inbox. Free: no paid service, no extra account. Orders that staff type in themselves (WhatsApp orders, shop sales) do not ring.

**Once, on a computer (about 5 minutes):**

1. **Database.** Supabase → **SQL Editor** → New query → paste all of `supabase/sale-alerts.sql` → **Run**. (Safe to run again.)
2. **The sender.** Supabase → **Edge Functions** → **Deploy a new function** → **Via Editor**. Name it exactly `sale-alert`. Delete the sample code, paste all of `supabase/functions/sale-alert/index.ts`, and **Deploy**. Then open the function's **Details** (or Settings) and turn **OFF** "Verify JWT" / "Enforce JWT verification", and save. No secrets are needed.
   (With the Supabase command line instead: `supabase functions deploy sale-alert --no-verify-jwt`.)

**On each staff phone (Android, Chrome):**

3. Install the staff app if you have not: open `https://allseazons.shop/staff/` in Chrome → menu ⋮ → **Add to Home screen** (or **Install app**).
4. Open the app → **Me** → **Alerts** → **Turn on sale alerts** → **Allow**. Then **Send a test**: a "Cha-ching! This is a test" notification should appear.

**Choose what rings (each phone on its own).** Under **Me → Alerts → What rings on this phone**, tick or untick:

- **New website order** (on to start with).
- **Every till sale.**
- **Low stock:** a toy you had several of is down to its last one, or sold out. One-off toys do not ring.
- **Order about to lose its hold:** a website order nobody confirmed, 30 minutes before its toys go back on sale.
- **Orders not collected:** once a day from 10:00, pickup orders (confirmed or paid) still waiting after a few days.
- **Morning to-do:** at 08:00, toys to review, toys with no photo and orders to confirm.
- **Day summary:** at 18:00, what the shop sold today.

The owner also sets two numbers there for the whole shop: **Low stock at** (1 left to start with) and **Not collected after** (3 days to start with).

The timed alerts need the **pg_cron** extension. Running `sale-alerts.sql` turns it on; if Supabase says it could not, open **Database → Extensions**, switch on **pg_cron**, and run `sale-alerts.sql` again. After a change to `sale-alerts.sql` or `index.ts`, run the file again and redeploy `sale-alert` the same way as step 2.

**Change the alert sound (optional).** With the app open you hear the cha-ching. With it closed, Android plays the phone's normal notification sound. To make that a cha-ching too: download `https://allseazons.shop/assets/sounds/cha-ching.wav` on the phone, then long-press a sale alert → **Settings** (or phone Settings → Apps → AS Staff / Chrome → Notifications) → the alert's category → **Sound** → pick the downloaded file. Some phones only list sounds in the Ringtones or Notifications folder; move it there with the Files app if needed.

**If an alert does not come:** make sure the phone is not in battery saver for Chrome (Settings → Apps → Chrome → Battery → Unrestricted), and that Do Not Disturb is off. In Supabase → Edge Functions → sale-alert → **Logs** you can see each alert being sent.

## Daily use

1. Take photos on your phone.
2. Staff app → **Add toys**: pick the price, choose the photos (from the phone, or drag a folder on the laptop).
3. **Review**: fix anything the AI got wrong, then **Approve all**.
4. Customers order on WhatsApp. In **Orders**: Confirm → Mark paid → Print sticker → Packed → Sent.
5. Walk-in sale: **Stock**, tick the toys, **Sell in shop**.

Tip: on your phone, open the staff app and choose **Add to Home Screen** so it opens like an app.

## Books (bookkeeping)

One-time step: in Supabase, open **SQL Editor**, paste all of `supabase/books.sql` and press **Run**. It only adds the Books tables, the private `receipts` photo storage and the report; nothing in the shop changes. Safe to run again.

- Directors (staff with the Owner job) see the Books (Home tile, or Books in the side menu).
- Anyone on staff can hand in a receipt from the + button ("Receipt or expense"); it waits under "To check" for a director.
- Receipts are read on the phone (`assets/vendor/tesseract`, about 7 MB the first time, then kept by the phone). No AI account needed.
- Boxes from the Boxes page count as stock bought in the month they were bought. Link a stock receipt to its box so it is not counted twice.

## The shop till

One-time step: in Supabase, open **SQL Editor**, paste all of `supabase/schema-paste.sql` and press **Run** (safe to run again; it keeps the stock, orders and staff). It adds the Till job, the payment type on shop sales and the day's cash-up.

- **Cashier sign-in**: Me, then Team, then add the person with only the **Till** job. They start on the till and can only sell, at the prices set in Stock, and see their own sales for the day. They cannot change prices or stock, and they do not see website orders.
- **Selling**: scan or type the code on the toy's tag (a USB or Bluetooth barcode scanner works like a keyboard), or tap toys. Pick Cash, MTN Money, Airtel Money or Card. For cash, type or tap the cash handed over and the till shows the change.
- **A toy not on the system yet** (new stock just opened, or one that was missed): tap **+ New toy**, type its name and price, and how many more are left on the shelf. The sale adds it to the stock and the Books. It stays off the website until someone adds a photo: on Stock, pick **Added at the till, needs a photo** to find these and check their name and price.
- **Discount**: tap 5%, 10% or 15%, or type an amount off in kwacha. It comes off the whole sale, is saved with the sale, and shows on the receipt and in the cash-up for each person. The Books count what the customer paid.
- **Customer's WhatsApp number**: type it before Complete sale, so the receipt is ready to send. The name is optional.
- **Receipt**: after each sale the receipt opens. **Send receipt picture** makes a JPEG picture of the receipt; on a phone or tablet the share menu opens, so pick WhatsApp and the customer. On a computer the picture is saved and the customer's WhatsApp chat opens to attach it. **Send as a message** sends the receipt as WhatsApp text. **Print** works with a till printer on 80 mm paper or any printer (a Bluetooth till printer on Android needs the printer's print app). Receipts have no tax lines; turnover tax is worked out in the Books.
- **Review links on every receipt**: on Settings, paste the shop's Google review link (Google Business Profile, then Ask for reviews, then copy the link) and the Facebook reviews link (the Page's Reviews tab; reviews must be switched on). Every receipt then ends with a short message and the links https://allseazons.shop/g and https://allseazons.shop/f, which open those review pages.
- **Receipts for website and WhatsApp orders**: in the Inbox, every paid, packed, sent or delivered order has a **Receipt** button, and the receipt opens by itself when an order is marked paid. Sending still needs a tap: sending fully by itself would need the WhatsApp Business API, which is a separate paid setup with Meta.
- **Stock and Books**: each sale takes the toys off the stock and the website straight away, and counts as a shop sale in the Books.
- **Cash-up**: Today's sales shows the day's money by payment type and by person. Count the drawer against Cash and the phone messages against MTN and Airtel. A wrong sale is cancelled by an owner in the Inbox, which puts the toys back in stock.
- Owners and Stock staff can change a price at the till, for example a discount.
