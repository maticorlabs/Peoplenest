# Security: threat model and coding standards

## What has to be protected

Salaries, bank and identity data, addresses, birth dates, documents, leave reasons, reviews, help desk questions; the right to act in somebody's name; WhatsApp and Anthropic tokens; correctness of balances and payroll.

## Trust boundaries

Browser to server, WhatsApp to webhook, Claude to interpreter, imported files, backup files. Everything that crosses them is data and is validated.

## Threats and measures

| Threat | Measure |
|---|---|
| Reading other people's records by changing an id | Services ask `policy` for the level before reading; not visible means 404; tests for every role and path |
| Manager reaches beyond the team | Team is calculated from the reporting line at each access; managers get an allow-list of fields |
| HR raises rights | Role changes only by administrators; no reset links for HR or administrators by HR; nobody may set their own salary except administrators |
| Moving a person under oneself to see data | Only HR and administrators change managers; changes are audited |
| Mass assignment | Schema with allowed fields for each request; unknown fields give 400 |
| Password guessing | scrypt, 5 attempts, 15 minutes lock, same answer and same work for unknown names; the change of a password in an open session counts in the same way and ends the session |
| Access that outlives a reset | A new password by link ends all sessions and the link with a phone |
| HR in its own record | People in HR see and change their own documents, tasks and pay only as far as every employee; colleagues or administrators keep their record |
| Deleted applicants in the audit log | The log names changed fields of applicants, never their values |
| Stolen session, CSRF | Cookie HttpOnly and SameSite=Lax, Secure behind HTTPS; token in a header; Origin check; tokens stored as hash |
| Take-over during first start | Set-up only from the PC itself (local host name, no proxy headers) |
| DNS rebinding | Host header must be local or the configured public address |
| Stored scripts | Text nodes only; `Content-Security-Policy` without inline scripts; downloads as attachment with `nosniff` |
| Dangerous uploads | Size limit, type detected from content, neutral file name, never executed or displayed in place |
| CSV formulas | Leading `= + - @`, tab and return are neutralised on export |
| Forged webhook | HMAC over raw bytes, constant-time comparison, phone number id must match; without configured secret everything is refused |
| Replay and duplicates | Unique message id in the same transaction as the booking; messages older than 15 minutes are not carried out |
| Linking somebody else's phone | Code only in the own signed-in session, 40 random bits, 10 minutes, once; silence for unknown senders; 5 wrong codes per hour and sender |
| Number passed to a new owner | If the user id known for a number changes, the link is dropped |
| Payslip link leaked | 256 random bits, 10 minutes, once, opening needs a button press so that link previews do not use it up, `no-store`, `no-referrer` |
| Manipulated text to Claude | Claude only returns a command from a fixed list; it gets no personal data except the sentence; rights and confirmation are enforced by the code |
| Race conditions | One transaction per operation, conditional updates |
| Secrets in backups or logs | Secrets encrypted with a key outside the backup; sessions and links removed from the copy; logs without contents |
| Malicious backup file | Format, size, integrity, application id, version and unexpected triggers or views are checked before the exchange |

**Remaining risks**: whoever controls the PC or the Windows account can read the database; disk encryption is recommended. Whoever holds an unlocked linked phone can use its WhatsApp. An attacker who knows sign-in names can lock accounts for 15 minutes.

## Coding standards

1. Every service method takes an `actor`, checks the right first, then validates, then writes inside one transaction, then audits.
2. SQL only with bound parameters; column names only from constants.
3. No `innerHTML`, no inline script or style attribute, no `eval`.
4. Money only as integer minor units; dates only through `core/dates.js`; the present only through the injected clock.
5. Never log request bodies, query strings, names, numbers or tokens.
6. Errors for users say what to do; technical details go to the log with a reference.
7. Every rule that protects data has a test that fails when the rule is removed.
8. Tests use only 127.0.0.1 and invented data.
9. New packages need a reason in the technology evaluation.
10. No credentials, personal names or machine paths in the repository.
