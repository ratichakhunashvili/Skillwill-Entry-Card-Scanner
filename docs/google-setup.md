# Google Sheets setup

Do this once, signed in as an administrator of the sheet. Google renames menu items from time to
time; look for the nearest match. Use **test data only** until step 7 has passed.

The script checks every request against a list of exact staff email addresses. Being in the same
organisation is not enough.

## 1. The sheet

1. Create a spreadsheet. In row 1 put exactly these four headers in A, B, C and D:

   `სახელი და გვარი` · `პროგრამა` · `მარცხენა ნომერი` · `მარჯვენა კოდი`

   **Already have a sheet with the older three headers?** Change C1 to `მარცხენა ნომერი` and type
   `მარჯვენა კოდი` in D1. Older rows may stay as they are: the script recognises a card saved earlier
   with one number. Then paste the new `Code.gs` into the script project and deploy it as a **new
   version** of the same deployment (Deploy → Manage deployments → edit → New version).

2. Note the **tab name** and the **spreadsheet ID** (the part of the URL between `/d/` and `/edit`).
3. Share it only with the staff who will scan, as **Editor**. Turn off link sharing.

## 2. A Google Cloud project

1. At <https://console.cloud.google.com> create a project.
2. APIs & Services → Library: enable **Apps Script API** and **Google Sheets API**.
3. Google Auth Platform (OAuth consent screen):
   - Audience: **Internal** if you use Google Workspace. Otherwise External, and add each staff
     member as a test user.
   - Data access: add the scopes `.../auth/spreadsheets` and `.../auth/userinfo.email`.
4. Clients → Create client → **Web application**. Under *Authorised JavaScript origins* add:
   - `http://localhost`
   - `http://localhost:5173`
   - your hosted `https://…` address, if you use one
5. Copy the **Client ID**. No client secret is needed.
6. Note the project **number** (Cloud overview → Dashboard).

## 3. The script

1. At <https://script.google.com> create a **new, standalone** project. Do not create it from the
   spreadsheet: sheet editors could then change the code and the staff list.
2. Project Settings: tick **Show "appsscript.json" manifest file**, and under *Google Cloud Platform
   project* choose **Change project** and enter the project number.
3. Replace `Code.gs` with [apps-script/Code.gs](../apps-script/Code.gs) and `appsscript.json` with
   [apps-script/appsscript.json](../apps-script/appsscript.json). Save.
4. Do not share the script project with scanning staff.
5. Project Settings → Script properties:

   | Property | Value |
   |---|---|
   | `SPREADSHEET_ID` | the sheet's ID |
   | `SHEET_NAME` | the tab name |
   | `ALLOWED_STAFF` | staff emails, comma separated. No domains, no `*` |
   | `WRITES_ENABLED` | leave unset for now |

6. Deploy → New deployment → type **API Executable** → access: anyone in your organisation.
   Copy the **deployment ID**.

   Without Google Workspace, the manifest's `"access": "DOMAIN"` is not available: change it to
   `"ANYONE"` before deploying. The staff list still decides who can write.

## 4. Connect the app

In the project folder, copy `docs\env-example.txt` to `.env.local` (PowerShell: `Copy-Item docs\env-example.txt .env.local`) and fill in:

```
VITE_GOOGLE_CLIENT_ID=<client ID from step 2>
VITE_APPS_SCRIPT_DEPLOYMENT_ID=<deployment ID from step 3>
```

Then run `npm run station` again (the values are built in). The yellow mock banner disappears.

## 5. First sign-in

Press „შესვლა Google-ით“ and approve access. With writes still off you should see
„ჩაწერა გამორთულია“. That means your account is recognised.

## 6. Turn writing on

Set the script property `WRITES_ENABLED` to `true`, sign out and in again in the app.

## 7. Check who can write, before any real student data

With a fictional record (use „ხელით შეყვანა“):

| Test | Expected |
|---|---|
| Account on `ALLOWED_STAFF` saves | a row appears; the app says it is saved |
| Same record again | „უკვე შენახულია“, no new row |
| Either number already on another row | refused as a conflict, no change |
| Account **not** on the list, even with sheet access | „უფლება არ აქვს“, no row |
| A listed account without access to the sheet | no row |
| Numbers like `0000123456` and `007,00042` | both stored exactly, as text |

If any line differs, set `WRITES_ENABLED` back to empty and stop.

The last-but-one line matters: it shows whether the script writes as the signed-in person (expected)
or as its owner. If a row does appear, every listed person can write through the owner's access, so
keep `ALLOWED_STAFF` tight.

Delete the test rows afterwards.

## If something fails

| Message in the app | Check |
|---|---|
| „Google-მა მოთხოვნა უარყო“ | Both APIs enabled (step 2), the script linked to that same Cloud project, the account allowed by the deployment. If all are right, try switching on *Google Apps Script API* at <https://script.google.com/home/usersettings> for that account |
| „კავშირი არასწორადაა გამართული“ | Deployment ID and client ID in `.env.local`, then rebuild |
| „უფლება არ აქვს“ | The exact email in `ALLOWED_STAFF`; the whole list is rejected if one entry is not a full address |
| „ცხრილის სათაურები არ ემთხვევა“ | Row 1, columns A to D (step 1) |
| „პასუხი ვერ მივიღეთ“ | Network, then *Executions* in the script project; the account needs Editor access to the sheet |
| The sign-in window shows an origin error | The exact address, including the port, under authorised origins (step 2.4) |

## Who changed what

- In the sheet: File → Version history shows edits and who made them.
- In the script project: *Executions* shows when functions ran. It holds no student details.
- Google Workspace administrators can also review Drive audit logs.

Staff with Editor access can edit the sheet directly, outside the scanner. Version history records it.
Remove access from `ALLOWED_STAFF` **and** the sheet when someone leaves.

## Hosting (only if another device needs it)

On the station itself `npm run station` is enough. For phones or other computers the app needs HTTPS.
Cloudflare Pages (free):

1. `npm run build`
2. In the Cloudflare dashboard: Workers & Pages → create a Pages project → upload assets → drag in
   the `dist` folder.
3. Add the `https://…pages.dev` address to the authorised origins (step 2.4).

The `_headers` file in `dist` applies the security policy. The page itself holds no secrets; saving
still needs a listed Google account.

## The two numbers

Both numbers on the back are saved on every row, as text. The app shows whether they agree
(`left = first × 65536 + second`, seen on one example card). It never changes or picks a number.
