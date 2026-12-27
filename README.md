# Beto Bot
`public/` website, `functions/api/` backend (Cloudflare Worker, entry `src/index.js`, with static assets), `bot/` gateway process. No database: sessions are signed cookies.

## 1. Install
Install Node.js 22+, then run `npm install`.

## 2. Discord Developer Portal (application 1558114197429026967)
- **Bot**: reset the token and copy it. No privileged intents are needed.
- **OAuth2**: copy the client secret. Add redirects `http://localhost:8787/api/callback` and `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/api/callback`.
- Leave "Requires OAuth2 Code Grant" off.
- Invite the bot to the report server too, with View Channel and Send Messages in the report channel.

## 3. Secrets
Copy `.dev.vars.example` to `.dev.vars` and fill it in. Make `SESSION_SECRET` a long random string:
`node -e "console.log(crypto.randomUUID()+crypto.randomUUID())"`

## 4. Run locally
`npm run dev`, then open http://localhost:8787. In a second terminal, `npm run bot`. Run `npm test` for the backend tests.

## 5. GitHub
    git init && git add . && git commit -m "Beto Bot"
    git branch -M main
    git remote add origin https://github.com/YOU/beto-bot.git
    git push -u origin main

## 6–7. Cloudflare
In **Workers & Pages**, create a **Worker** from the GitHub repository. Build command: empty. Deploy command: `npx wrangler deploy`. The Worker name should match `name` in `wrangler.toml`. Then in **Settings → Variables and Secrets** add the three secrets.

## 8. Keep the bot online
The website works through Discord's REST API even when `bot/` is stopped; the process only makes the bot show as online. Cloudflare Workers cannot run it as written. On a VPS or other always-on host:

    npm i -g pm2
    pm2 start bot/index.js --name beto --node-args="--env-file=.dev.vars"
    pm2 save && pm2 startup

After regenerating the token, update it in Cloudflare and on the bot host.

## Limits
- Discord only bulk deletes messages younger than 14 days. Each request handles up to 100 and searches the latest 500.
- Threads and forum posts are not listed.
- DMs require Manage Server, and members can block them.
- Deleting a category keeps its channels.
- Deployed server owners should be told that operation reports, including an existing invite link, go to your report channel.
