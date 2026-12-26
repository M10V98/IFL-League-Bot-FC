# IFL League Bot (starter)

A separate Discord bot for the IFL league. This folder is independent of the FC Valenza bot and has its own SQLite database. The starter includes a shared EA Pro Clubs API layer, club-name search, ID verification, team linking, and read-only commands for club, player, match, playoff, and leaderboard data.

## Save this project

The project folder is `C:\Users\User\Desktop\fc27-league-bot`. Keep it separate from the FC Valenza bot folder. The GitHub target is [IFL-League-Bot-FC](https://github.com/M10V98/IFL-League-Bot-FC).

## What is in the starter

- `/league` menu with club search and link, linked-team list, club overview, current and career player stats, league/playoff/friendly match history, playoff achievements, and EA current-season/all-time leaderboards.
- EA requests are isolated in `src/Services/eaApi.js`, with short caching, request timeouts, bounded retries, ID checks, and low request volume.
- SQLite tables are separate and ready to hold teams, seasons, fixtures, player match stats/PI, editable weekly awards, contracts, transfers, moderation cases, and channel settings.
- No FC Valenza bot token, database file, Discord server data, or player history is copied into this project.

## First Discord setup

The application client ID is already set in `.env.example`. In Discord Developer Portal, open this application and create/reset its **Bot Token**. Keep that token private. Add it to Railway as `TOKEN`; don’t paste it into GitHub or a public chat.

The bot needs to be invited with the `bot` and `applications.commands` OAuth scopes. It only needs to see and send messages in the test server for the current commands. `/league action:Link a league team` is limited to members with **Manage Server** permission.

## Run locally

1. Copy `.env.example` to `.env` and add the bot token and test server ID.
2. Install Node.js 20 or newer.
3. Run `npm install`.
4. Run `npm run deploy:commands` to register `/league` in the test server.
5. Run `npm start`.

## Railway

Create or connect the Railway service from this folder/repository. Add `TOKEN` and `CLIENT_ID=1586448841857573106` to Railway Variables. Add a persistent volume mounted at `/data` and set `DATABASE_PATH=/data/league.sqlite`. Set `GUILD_ID` to the test server while commands are being checked. Once the bot is stable, leave `GUILD_ID` empty and redeploy commands globally if desired.

## EA Pro Clubs API

EA does not publish a supported API contract. The routes and parameters in `src/Services/eaApi.js` follow the [community endpoint reference](https://github.com/alex-jordan547/proclubs-sdk/blob/main/docs/reference/ea-endpoints.mdx). EA can alter the endpoints or block requests; the bot reports those failures and the manual numeric Club ID path remains available. Current-gen platform is `common-gen5`; Switch is `nx`. EA returns at most ten match rows per match-type request.

## Still to build for league operations

The schema is only a foundation. Fixture-to-match reconciliation, table calculation, automatic multi-team polling, the league PI formula, editable TOTW approval, contract/transfer policy, live table rendering, and the league’s detailed moderation actions still need implementation against the league’s agreed rules. None of those rules are guessed in this starter.
