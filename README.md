# Marqueuette

> **Live site:** [https://marqueuette.onrender.com/](https://marqueuette.onrender.com/)
>
> **Run it locally:** open a terminal in the project folder and run `npm install`, then `npm start`,
> then open **http://localhost:3000** in your browser. Do not double-click `index.html` — login and
> search need the little server, because a page opened straight from disk cannot keep a login cookie.
>
> **No sign-up needed to demo:** with no `.env` file the app runs on built-in **sample posts** and
> shows a **Sample data** badge. The numbers are sample data by design.
>
> **No database needed either:** with no `.env` file, accounts and history live in plain
> JSON files, so a fresh clone runs with `npm install` + `npm start` and nothing else. A Postgres
> line (`DATABASE_URL`) is only needed once the site is **deployed**.
>
> **Google sign-in appears only when it is set up:** the "Continue with Google" button is shown
> only if `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are in `.env`. Without them the button and
> its "or" divider stay hidden, and email/password sign-in still works.

## 1. What Marqueuette Is

This repository contains the source code for the **Marqueuette** project — a brand-comparison app that takes two names, shops their saved posts, and returns a plain-English verdict on who leads where. This page explains what it is for and how to clone it.

###  Project Directory Structure
```text
Marqueuette/
server/                  (the back end, same shape as the browser side)
├── index.js             (entry point: just starts the server)
├── composition/app.js   (the one place that joins everything together)
├── edge/routes.js       (web routes: source, posts, explain, questions, usage, auth)
├── use-cases/           (what the app does: explain-decision, research answers,
│                         daily research limit, token usage)
├── adapters/            (Groq model, Wikipedia, GDELT, Hacker News, Statcounter)
├── store/index.js       (picks the store: Postgres if DATABASE_URL is set, else JSON)
├── store/post-store.js  (JSON store: saved posts in data/posts.json)
├── store/postgres-store.js (Postgres store: the same reads, real tables)
├── store/account-store.js  (accounts, sessions and per-account history)
├── config/settings.js   (the one settings file)
├── auth.js              (local sign up / sign in / guest + Google)
│                         guests see demo use cases only, never live research
├── .data/               (local accounts file, git-ignored)
└── data/posts.json      (posts already saved in the store)
css/
├── style.css            (Apple-grade translucent glassmorphism & styles)
├── auth.css             (sign-in sheet styles)
└── mqt-ext.css          (small extra styles for the landing map and badges)
js/
├── data/demo-data.js    (ALL sample data: entities, matchups, feed posts)
├── data/country-users.js    (sample user counts for the landing map)
├── domain/                  (pure rules, no page and no network)
│   ├── matchup.js           (splits typed text into brand names, drops filler)
│   ├── verdict.js           (scores, headline, "who leads where")
│   ├── explainer.js         (picks the chart type by rule, writes the short line)
│   └── country-stats.js     (map numbers and label text, same answer every run)
├── application/             (what the page can ask for)
│   ├── compare.js           (build a comparison from the names typed)
│   └── explain.js           (ask for the plain-English answer)
├── ports/ports.js           (the labelled doors: content, posts, explain, account)
├── adapters/                (the plugs behind those doors)
│   ├── sample-source.js     (built-in sample posts, works with no keys)
│   ├── post-gateway.js      (cleaned posts from the server)
│   ├── explain-gateway.js   (server explanation)
│   └── account-gateway.js   (sign in, sign up, guest and Google)
├── composition/app.js       (the one place that decides which plug is in use)
├── vendor/simplemaps/       (third-party world-map engine, unchanged)
├── script.js                (page layer: draws and listens only)
├── landing.js               (Header, scroll reveals, typewriter)
├── script-landing-map.js    (draws the landing map, asks the rules for the label)
├── auth.js                  (Sign-in sheet on the landing page)
└── mqt-ext.js               (small page extras)
tests/                   (16 files, all mocked: no network, no model: npm test)
index.html                 (Structure & semantic markup only)
package.json               (scripts and dependencies)
package-lock.json          (exact package versions, keep it in Git)
render.yaml                (Render blueprint: build and start commands)
.gitignore                 (keeps node_modules, .env and accounts out of Git)
README.md                  (What the project is and how to clone it)
```

* **`index.html`**: Handles the layout, sections, navigation bars, and modals.
* **`npm test`**: Checks the rules on their own — no browser, no server, no database.
* **`css/style.css`**: Handles color palettes, typography, responsive grids, and translucent blur materials.
* **`script.js`**: Page layer only — draws the charts, reads input, listens for clicks. The rules and data sit behind it.
* **`domain/`**: The pure rules. Give it posts, it returns numbers — no page, no network, so it can be swapped or tested alone.
* **`ports/` + `adapters/`**: Small labelled doors and the plugs behind them, so the page never talks to the server directly. Signing in goes through `adapters/account-gateway.js`.
* **`demo-data.js`**: Holds every sample number the app shows. Change this file only, and the whole demo shows a different dataset.
* **`store/index.js`**: The one file that chooses the storage. No `DATABASE_URL` means the JSON files, so the professor's clone still runs with no setup.
* **`store/postgres-store.js`** + **`store/account-store.js`**: Postgres tables for saved posts, accounts, sessions and history. History is filed under the account's internal id, never the email.

---

## 2. How to Clone the Repository

**Cloning** downloads the entire project—all files and their full version history—from GitHub onto your own computer, so you can open and edit it in your code editor.

Follow these instructions in your terminal or command prompt to download your local working directory.

### Prerequisites
Ensure [Git](https://git-scm.com/) is installed on your computer.

### Step 1: Open Terminal or Command Prompt
* **Windows:** Press `Win + S`, type `cmd`, and press **Enter**.
* **macOS / Linux:** Open the **Terminal** application.

### Step 2: Navigate to Your Working Directory
Use the `cd` (change directory) command to choose where to save the project (for example, your Desktop):
```bash
cd Desktop
```

### Step 3: Clone the Repository
Run the clone command using the repository URL:
```bash
git clone https://github.com/justinbaliwag/Marqueuette.git
```

### Step 4: Enter the Cloned Directory
Move into the newly created folder:
```bash
cd Marqueuette
```

*Verification:* Run `dir` (Windows) or `ls` (macOS/Linux). You should see the project files, including `index.html`.

---

## 3. Turning the Site On

The live site is already running at **[https://marqueuette.onrender.com/](https://marqueuette.onrender.com/)** —
open that address and use it. No setup, no install, nothing to type.

To run a copy on your own computer instead: `npm install`, then `npm start`, then open
**http://localhost:3000**.

Render's free instance sleeps after about 15 minutes without visitors, so the live address can
take up to a minute to wake the first time you open it. That is normal.

---

## 4. Where the Data Goes

There is no fixed database. `store/index.js` is the only file that chooses, so nothing else in the
project knows which one is live.

| Setup | What is used | Where it lives |
|---|---|---|
| No `.env` (fresh clone) | JSON files | `server/data/posts.json` for posts, `server/.data/` for accounts, sessions and history |
| `.env` with `DATABASE_URL` | Postgres | Tables for posts, accounts, sessions, per-account history and research attempts |

History is filed under each account's internal id, never the email address.
Research attempts for the daily limit are kept apart from history
(`server/.data/research-attempts.json` without a database), so clearing history
does not reset them.

---

## 5. Google Sign-In (optional)

The sign-in sheet always offers email/password and a guest account. Google is extra, and it is
hidden until the server says it is ready:

* Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to `.env`, then start the server again.
* With both set, the **Continue with Google** button and its "or" divider show up.
* With either one missing, they stay hidden and the rest of sign-in works as normal.

Here is the sign-in sheet on the live site, with the Google button showing.

**Sign in**

![Sign in sheet on the live site, with the Continue with Google button](docs/signin.png)

**Sign up**

![Sign up sheet on the live site, with the Continue with Google button](docs/signup.png)

---

## 6. Live Research (optional)

Demo mode needs no keys: anyone can open the predefined sample use cases. Any
other prompt is live research, which needs a signed-in account and a Groq key.
Guests who type their own question are asked to sign up or sign in.

* Set `GROQ_API_KEY` and `RAG_QUESTIONS_ENABLED=true` in `.env`, then restart.
  With no key, research and the comparison summary stay off.
* Sources: Wikipedia and its pageviews, GDELT news, Hacker News and Statcounter.
* `RESEARCH_DAILY_LIMIT` caps research questions per account per day (midnight
  to midnight, Asia/Manila). Leave it blank for no limit. Every attempt counts.
* `GROQ_DAILY_TOKEN_LIMIT` drives the token bar in Settings > Data.
* `GEMINI_API_KEY` and `GEMINI_MODEL` add a backup model: when Groq answers
  429 or 503, the same call is retried once on Gemini. Each answer records
  which model wrote it.
* Charts are chosen by code from the planner's label: bars for totals, a line
  for a daily trend, and a "metric not available" note for figures such as
  sales that no connected source publishes.
* `RAG_PILOT_ACCOUNT_IDS` optionally limits research to listed account ids.

Every setting is described in `.env.example`. On Render, set the values in the
dashboard (`render.yaml` lists them) and set `DATABASE_URL`, or accounts and
research counts are lost on each redeploy.
