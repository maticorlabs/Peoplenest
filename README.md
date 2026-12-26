# Peoplenest

HR software for small and medium companies. Employees do their everyday errands through WhatsApp or in an installable web app; HR and administration work in the same web application.

## Requirements

Node.js 24 or newer. For the end-to-end tests also Microsoft Edge.

## Start

Windows: double-click `start.cmd`. It prepares the program at the first start, runs it in the background and opens the browser. `stop.cmd` ends it.

Other systems or a server:

```
npm ci --omit=dev
npm start
```

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | port | 4310 |
| `PEOPLENEST_DATA` | data folder, created on the first start | `data` in this folder |
| `PEOPLENEST_HOST` | `127.0.0.1` for this PC only, `0.0.0.0` for all network connections, for example behind a proxy on another device | 127.0.0.1 |
| `PEOPLENEST_KEY` | key for stored service tokens, 64 hexadecimal characters | file `master.key` in the data folder |

## Guides

The application shows them under Guide; here they are as files:

- [First steps](public/guide/start.md)
- [Every day, for employees and managers](public/guide/daily.md)
- [HR and administration, payroll](public/guide/office.md)
- [Connect WhatsApp](public/guide/whatsapp.md)
- [Other devices, public address, installation as an app](public/guide/devices.md)
- [Backup, update, limits](public/guide/care.md)

The connections to the WhatsApp Business Cloud API and to Claude follow the official documentation and are tested against local stand-ins. **Nobody has seen them work with the live services yet.** The live test of WhatsApp follows when a WhatsApp Business account is connected.

## Install as an app

The web application can be installed on PC and phone (browser menu: install app, or add to home screen). Browsers allow this on the PC itself and under an https address. The device keeps only the interface, never personal data. After a change of the mark, `node bin/make-icons.js` draws the icons again.

## Backup and forgotten passwords

A backup is written every day to `backups` in the data folder; the newest 14 are kept. Administrators create, download and restore backups in the web application. Without it, also on another PC:

```
node bin/restore.js path/to/backup.db
node bin/admin-link.js [sign-in name]      a link with which an administrator sets a new password
```

Backups contain personal data and salaries in readable form. They do not contain the key for the stored service tokens (`master.key`): after moving to another PC, the WhatsApp and Claude tokens are entered again.

## Checks and tests

```
npm ci
npm run build             checks syntax and imports of all files
npm run test:unit
npm run test:integration
npm run test:api
npm run test:e2e          the main journeys and every page in Microsoft Edge, without a visible window
npm run test:performance  200 people; measures times and therefore runs by itself
```

The tests use temporary folders and only the address 127.0.0.1. `.github/workflows/test.yml` runs the same commands on GitHub with every change; it needs no secrets.

## Structure

`bin` start and stop, `src/core` helpers, `src/domain` business rules, `src/http` web server, `src/whatsapp` WhatsApp, `public` interface, `test` tests.

## Licence

No licence has been chosen yet, so all rights are reserved.
