# Backup, update and limits

## Backup

Peoplenest writes a backup every day into the folder `data\backups` and keeps the newest 14. They are on the same PC: if it breaks, they are lost as well. So download one regularly under Backups and keep it on another device.

A backup contains everything, salaries and documents included, in readable form. Store it as carefully as a personnel file. Tokens for WhatsApp and Claude are encrypted; the key is not part of the backup.

"Restore" replaces all present data. The present state is saved before.

## Move to another PC

1. Download a backup.
2. Copy the program folder without `data` and `node_modules` to the new PC, start it and create an administrator.
3. Choose Backups, Restore from a file. Then sign in with your old access.
4. Enter the tokens for WhatsApp and Claude again.

## Update

1. Make a backup and run `stop.cmd`.
2. Replace all files of the program folder except `data`, and delete the folder `node_modules`.
3. Run `start.cmd`. The database is brought up to date by itself; a backup is written before.

## No administrator can sign in

Open a command window in the program folder and run `node bin/admin-link.js`. It shows a link with which an administrator chooses a new password.

## Peoplenest does not start

The last lines of `data\server.log` tell the reason. If another program uses port 4310, enter `set PORT=4311` in a command window and run `start.cmd` there.

## Limits you should know

- Peoplenest knows no tax, social security or labour law. Payslips contain what you enter.
- It is made for one company with one currency, one time zone and up to a few hundred people.
- Texts are in English.
- The connections to WhatsApp and Claude were tested with stand-ins, not with the real services.
- People who have left stay in the records; there is no function to delete or anonymise a person after the retention period.
- There are no e-mails: invitation links are sent by you.
- Working time law, for example breaks and longest hours, is not checked.
- Files are checked by type and size, but not for viruses.
- Everybody with access to the Windows account and the folder `data` can read the data. Protect the PC with a password and drive encryption.
