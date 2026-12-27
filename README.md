# Baon

A budget tracker for a student on a weekly allowance, in Philippine pesos. Each person signs in to their own budget. It runs on your computer or online on Railway.

## Start it on your computer

1. Install [Node.js](https://nodejs.org) 22.13 or newer.
2. On Windows, double-click `start-windows.bat`. On any system, you can open a terminal in this folder and run:

   ```
   npm start
   ```

3. Open http://localhost:3000 and create an account. If you used version 1, copy your old `data` folder into this one first: the first account you create gets that data.

There is nothing else to install. Press Ctrl+C in the terminal to stop the app.

## How the weekly number works

    left this week = allowance + other income
                     - expenses
                     - money moved to savings
                     - unpaid bills due by the end of the week (overdue ones included)

- **Allowance:** the current week counts your allowance even before you receive it. Click "I got my allowance" when it arrives so it is also added to your money on hand.
- **Bills:** paying a bill adds an expense and moves a repeating bill to its next due date. Deleting that expense makes the bill due again.
- **Limits:** a category limit covers one week. Going over shows a warning and does not block the entry.

## Files

| File | What it does |
|---|---|
| `src/server.js` | Starts the app |
| `src/app.js` | Matches each web address to an action |
| `src/accounts.js` | Accounts, passwords and sign-in sessions |
| `src/limiter.js` | Slows down password guessing |
| `src/budget.js` | The budgeting rules and database queries |
| `src/db.js` | The database tables |
| `src/dates.js` | Week and due date calculations |
| `public/rules.js` | Email, username and password rules, shared by the page and the server |
| `public/` | The web page: `app.js` has the pages, `ui.js` the shared helpers |
| `test/budget.test.js` | Automated tests |
| `Dockerfile`, `railway.json` | How Railway builds and checks the app |

Good reading order: `db.js`, `budget.js`, `app.js`, then `public/app.js`.

## Run the tests

    npm test

The tests use a temporary database, so they never touch your real data.

## Put it on Railway

1. Push this folder to a GitHub repository.
2. In a Railway project, create a service from that repository.
3. Attach a volume to the service, mounted at `/data`. The app refuses to start without one, because Railway erases other files on every deploy.
4. Generate a domain for the service.
5. Anyone with the link can create an account. To limit sign-ups, set `INVITE_ONLY` to `true` and `SIGNUP_CODE` to a code you give people.

Run only one copy (replica) of the service, because SQLite files belong to one server.

## Your data

Accounts (username, email and scrambled password) are in `data/accounts.db`, and each person's budget is a separate file in `data/users/`. To back up, stop the app and copy the `data` folder.

Passwords are stored as salted scrypt hashes, never as text. The app does not send email yet, so it cannot confirm an address or reset a forgotten password. Whoever runs the server can open the budget files, so tell the people you invite.

## Settings

Set these environment variables if you need them:

- `PORT`: use a port other than 3000
- `DATA_DIR`: keep the data somewhere else
- `INVITE_ONLY`: set to `true` to ask for an invite code at sign-up (off by default)
- `SIGNUP_CODE`: the invite code, used only when `INVITE_ONLY` is `true`
- `TIME_ZONE`: decides when a new day starts (default `Asia/Manila`)

The Hanken Grotesk font is included under the SIL Open Font License (`public/fonts/OFL.txt`).
