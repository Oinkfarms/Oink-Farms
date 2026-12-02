# Oink Farms

The public farm site and admin interface are published from this GitHub repository:

- Public site: <https://oinkfarms.github.io/Oink-Farms/>
- Admin page: <https://oinkfarms.github.io/Oink-Farms/admin/>

GitHub Pages serves static pages only. The admin screen uses the Node API and PostgreSQL service defined in `render.yaml` for secure login and shared farm data.

## Local development

1. Install Node.js, then run `npm ci`.
2. Run `npm start`.
3. Open <http://localhost:3000> for the public home page or <http://localhost:3000/admin> for the admin portal.
4. The local-only default password is `oink123`. Set `ADMIN_PASSWORD` before exposing the API beyond your computer.

Without `DATABASE_URL`, local development uses `data/oinkfarms.xlsx`. Do not add that workbook or any `.env` file to Git.

## Hosted admin setup

1. In Render, create a Blueprint from this repository and review the current prices for the web service and persistent PostgreSQL database before confirming creation. The blueprint is configured to create both resources.
2. Set `ADMIN_PASSWORD` in the Render service environment to a new, strong password. Do not reuse passwords that have been shared in chat.
3. Wait for the service health check to pass at `/health`. The default frontend API address is `https://oink-farms-admin-api.onrender.com`.
4. The GitHub Pages admin page signs in to that API. The API accepts browser requests only from `https://oinkfarms.github.io`.

If Render assigns a different service URL, update the `API_BASE` default in `admin/index.html` and publish that change.

## Import the existing workbook

The workbook is intentionally excluded from Git. Import it from a trusted local machine after Render has created the database:

1. In Render, copy the PostgreSQL **external** connection string and keep it private.
2. From this project folder in PowerShell, set the connection string without pasting it into chat:

   ```powershell
   $env:DATABASE_URL = Read-Host "Paste the private Render external database URL"
   $env:DATABASE_SSL = "true"
   npm run migrate:workbook
   Remove-Item Env:DATABASE_URL
   Remove-Item Env:DATABASE_SSL
   ```

3. The importer refuses to write if the hosted database already contains rows. It imports the workbook in one transaction and prints per-sheet row counts.

The `data/oinkfarms.xlsx` file stays local and is never uploaded to GitHub or the Pages artifact.

## GitHub Pages

The Actions workflow deploys the static repository root on pushes to `main`. The public homepage and `admin/index.html` are available on Pages; the API and database run separately on Render. Never commit the workbook, passwords, database URLs, or other credentials.
