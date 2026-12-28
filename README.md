# Montra

Your money. Your lifestyle. A personal finance companion that shows what you can safely spend after bills and savings.

## Start it on your computer

1. Install [Node.js](https://nodejs.org) 22.13 or newer.
2. On Windows, double-click `start-windows.bat`. On any system, you can open a terminal in this folder and run:

   ```
   npm start
   ```

3. Open http://localhost:3000 and create an account. If you used version 1, copy your old `data` folder into this one first: the first account you create gets that data.

There is nothing else to install. Press Ctrl+C in the terminal to stop the app.

## How the numbers work

    cash now      = opening balance + income received - expenses - money moved to savings
    safe to spend = cash now - unpaid bills due before your next income - savings still planned - credit card debt
                    - what a coming payday will be short of for its own bills

- **Bills** are set aside while unpaid. Paying one lowers cash and the amount set aside together, so safe-to-spend doesn't move.
- **Paydays** follow days of the month (15 and 30, and so on; a short month uses its last day). Income set to be added by itself is recorded on its payday the next time anything opens the records, dated that payday. The person can say it is late or that the amount was different.
- **The automatic budget** (`public/autoplan.js`) takes bills and family support from the monthly income, saves 10%, 20% or 30% of the rest, and splits what is left by lifestyle answers and up to 90 days of real spending. It is plain arithmetic, not an AI service. It is worked out again on each payday, and leaves amounts set by hand alone.
- **Savings** leave cash when you move them to a goal. They are protected, and are never counted as an expense.
- **Installments** split a total exactly. Fees are only what you type in.
- **Accounts** say where the money is: e-wallets, banks and cash. Everyday accounts add up to cash; savings accounts hold goal money and other savings.
- **Credit cards** are money you owe. A purchase counts as spending right away and adds to what you owe, but cash only drops when you pay the card. Paying the card is a transfer, never a second expense.
- **Savings jar**: a fixed amount to drop in every day or week. It is protected like any goal, and the calendar shows what it could reach.
- **Money after bills** = every counted account - unpaid bills due before your next income - what counted credit cards are owed. Turning an account off leaves it out of this figure only. Turning a credit card off means someone else pays it, so it is left out of safe-to-spend too.
- **Transfers** between your own accounts are not income or an expense. Only a fee is.
- **Money cycle**: weekly, twice monthly, monthly, irregular or custom dates. Plans adjust to fit.

The assistant in `public/assistant.js` follows written rules. No AI service is connected. It reads figures from `public/money.js` and only drafts changes; nothing is saved until the person confirms.

## Files

| File | What it does |
|---|---|
| `src/server.js` | Starts the app |
| `src/app.js` | Matches each web address to an action |
| `src/accounts.js` | Accounts, passwords and sign-in sessions |
| `src/firebase.js` | Checks Google sign-ins and sends reset emails |
| `src/convert.js`, `src/rates.js` | Converts every amount when the currency changes, with daily rates |
| `src/cloud.js` | Keeps records in Firestore |
| `src/google.js` | Signs the server in to Google with its key |
| `src/reminders.js`, `public/reminders.js`, `public/firebase-messaging-sw.js` | Decides, sends and shows reminders |
| `src/limiter.js` | Slows down password guessing |
| `src/budget.js` | Checks and saves changes, and undo |
| `src/db.js` | The database tables, and the upgrades from earlier versions |
| `public/money.js` | Every calculation, used by the page and the tests |
| `public/assistant.js` | The assistant's rules |
| `public/app.js`, `pages.js`, `sheets.js`, `chat.js`, `account.js` | The interface, in React without a build step |
| `public/ui.js`, `brand.js` | Building blocks and the logo |
| `public/style.css` | Colors, type, layout and forms |
| `public/checks.js` | Checks and warnings that depend on your own records |
| `public/calendar.js`, `calendar-data.js` | The calendar and pinned notes, and what goes on each day |
| `public/accounts-page.js` | The Accounts page, its cards and its forms |
| `public/jar.js` | The Savings Jar and its calendar |
| `public/choices.js` | The income, bill and goal options in the dropdowns |
| `public/billpicker.js` | Choosing several bills at once |
| `public/rules.js`, `dates.js`, `format.js` | Account rules, dates, and how money is written |
| `test/` | Automated tests |
| `Dockerfile`, `railway.json` | How Railway builds and checks the app |

Good reading order: `public/money.js`, `src/db.js`, `src/budget.js`, then `public/pages.js`.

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

The first time Montra opens a file from version 3 or older, it saves an untouched copy beside it ending in `.before-montra`. Files from before accounts get one ending in `.before-accounts`, and files from before credit cards get `.before-cards`.

Passwords are stored as salted scrypt hashes, never as text. Reset emails and Google sign-in need Firebase (see below); without it, a forgotten password cannot be reset. Whoever runs the server can open the budget files, so tell the people you invite.

## Google sign-in and Forgot Password

Accounts and records stay in Montra. Firebase only confirms who someone is with Google and sends the reset email. In the [Firebase console](https://console.firebase.google.com):

1. Create a project, then add a web app to it. Copy its `apiKey` and `projectId`.
2. Under **Authentication, Sign-in method**, turn on **Google** and **Email/Password**.
3. Under **Authentication, Settings, Authorized domains**, add the domain Montra runs on.
4. Password reset emails: with `FIREBASE_SERVICE_ACCOUNT` set (see below), nothing to do. The link opens Firebase's own page, and the password set there is accepted by Montra at the next sign-in, within 24 hours. Without it, customize the action URL under **Authentication, Templates, Password reset** to the address of Montra. Firebase refuses that on some projects.
5. For iPhones: in the [Google Cloud console](https://console.cloud.google.com/apis/credentials), open the project's **Web client** and add `https://<Montra's address>/__/auth/handler` under **Authorized redirect URIs**. Google opens in the same tab there, and refuses to return without this.
6. Set `FIREBASE_API_KEY` and `FIREBASE_PROJECT_ID` on the server.

## Records in Firestore, and reminders

Without these settings, records stay in files and there are no reminders. To turn them on, do the steps above first, then:

1. In the Firebase console, create a **Firestore** database.
2. Under **Project settings, Service accounts**, choose **Generate new private key**. Paste the whole file into `FIREBASE_SERVICE_ACCOUNT` on the server, then delete the file. This one is a secret: anyone who has it can read and change every record. Never put it in GitHub or a chat.
3. For reminders, set `FIREBASE_APP_ID` (Project settings, General) and `FIREBASE_VAPID_KEY` (Project settings, Cloud Messaging, Web Push certificates).

Only Montra's server talks to Firestore, so the database rules can refuse everyone else:

    rules_version = '2';
    service cloud.firestore {
      match /databases/{database}/documents {
        match /{document=**} {
          allow read, write: if false;
        }
      }
    }

Good to know:

- Usernames, passwords, sessions and reminder devices stay in `accounts.db`, so the volume is still needed. Back it up: it also says whose records are whose.
- Records already in a file move to Firestore the first time their owner opens Montra. The file stays as `users/<id>.db.moved-to-firestore`.
- Once records are in Firestore, the app refuses to start without `FIREBASE_SERVICE_ACCOUNT`.
- Undo covers the latest change, until the server restarts.
- Reminders go out once a day from 8 am: bills due tomorrow and today, overdue bills (the day after, then weekly) and paydays. Each person turns them on per device in Profile. On an iPhone, Montra has to be added to the Home Screen first.

## Settings

Set these environment variables if you need them:

- `PORT`: use a port other than 3000
- `DATA_DIR`: keep the data somewhere else
- `INVITE_ONLY`: set to `true` to ask for an invite code at sign-up (off by default)
- `FIREBASE_API_KEY` and `FIREBASE_PROJECT_ID`: turn on Google sign-in and password reset emails
- `FIREBASE_SERVICE_ACCOUNT` (secret): keeps records in Firestore
- `FIREBASE_APP_ID` and `FIREBASE_VAPID_KEY`: turn on reminders
- `SIGNUP_CODE`: the invite code, used only when `INVITE_ONLY` is `true`
- `TIME_ZONE`: decides when a new day starts (default `Asia/Manila`)

Icons are from Phosphor (MIT License). The Commissioner font is included under the SIL Open Font License (`public/fonts/OFL.txt`). React, htm and the Firebase web SDK (Apache License 2.0) are in `public/vendor/`.
