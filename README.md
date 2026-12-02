# Oink Farms

The public farm site and admin interface are published from this GitHub repository:

- Public site: <https://oinkfarms.github.io/Oink-Farms/>
- Admin page: <https://oinkfarms.github.io/Oink-Farms/admin/>

The public site is static on GitHub Pages. The admin page signs in with Google and reads/writes farm data directly in a private Google spreadsheet. No server password or GitHub write token is used by the browser.

## Configure Google Sheets access

1. Sign in to Google as `oinkswinefarms@gmail.com` and upload the private `data/oinkfarms.xlsx` workbook to Google Drive. Open it with Google Sheets and save/convert it to a Google spreadsheet. Keep the spreadsheet private.
2. In Google Cloud Console, create a project, enable the Google Sheets API, configure the OAuth consent screen for external users, and create an OAuth **Web application** client.
3. Add `https://oinkfarms.github.io` to the OAuth client’s authorized JavaScript origins. Add `http://localhost:3000` if testing locally. During OAuth testing, add the admin and approved team accounts as test users.
4. In `admin/config.js`, set the OAuth client ID and the spreadsheet ID from the Google Sheets URL. These identifiers are public configuration, not passwords or API secrets.
5. In Google Sheets, use **Share** to grant access only to registered team Google accounts. Give the farm owner account ownership and team members Editor or Viewer access as appropriate. The spreadsheet’s sharing permissions control access to the actual data.
6. Publish the changed `admin/config.js` and admin page through the GitHub Pages workflow.

The spreadsheet has five tabs: `Animals`, `Feed`, `Expenses`, `Investors`, and `Orders`. Each tab uses the corresponding field names as row 1 headers. The admin page creates missing tabs and headers on first sign-in; existing non-empty tabs with unexpected headers are left untouched and produce a clear error.

Google OAuth consent and access to the sheet are both required. The Pages HTML is public, but a user who has not been granted spreadsheet access cannot read or change farm records. For an app in OAuth testing mode, Google only permits the accounts listed as test users; publishing a generally available OAuth app may require Google verification.

The admin toolbar links to the spreadsheet and downloads it as an Excel `.xlsx` file. Use the spreadsheet’s normal version history and sharing controls for recovery and collaboration.

The admin portal keeps the Google access token and signed-in email in tab-scoped `sessionStorage`, so reloading the same tab reuses the login until the tab session ends or the Google access token expires. Signing out clears this session data. Farm records themselves are not stored in browser storage. Google access tokens are short-lived; after expiry, sign in again to continue.

## Local development

1. Install Node.js, then run `npm ci`.
2. Run `npm start`.
3. Open <http://localhost:3000> for the public home page or <http://localhost:3000/admin> for the local server-backed admin portal.
4. The local-only default password is `oink123`. Set `ADMIN_PASSWORD` before exposing the local API beyond your computer.

The local server uses `data/oinkfarms.xlsx` when `DATABASE_URL` is not configured. Do not add the workbook or any `.env` file to Git.

## Important storage limits

GitHub Pages cannot write back to the repository or to an Excel file stored as a Pages asset. Farm records are stored in Google Sheets, and the spreadsheet is not committed to this public repository. Never place workbook data, OAuth client secrets, Google credentials, passwords, or access tokens in the repository.
