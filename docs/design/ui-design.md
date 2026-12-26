# UI/UX design: Peoplenest

## Principles

1. **Today first.** The start page shows what needs an action now, not statistics.
2. **One subject, one place.** A person's page contains everything about that person; lists lead there.
3. **Explain numbers.** Each balance and each payslip line can show how it was calculated.
4. **Plain words.** "Leave", "Pay", "Check in"; no internal terms, no emoji.

## User journeys

| Journey | Steps |
|---|---|
| First start | Welcome, company details, own sign-in, choice "Start empty" or "Load demo data", then Today with a short to-do list (add people, holidays, connect WhatsApp, back up) |
| Employee applies in WhatsApp | `apply leave`, type by number, dates, full or half, summary, `1` to send |
| Employee applies in the web | Leave, Request, dates with live count of working days and remaining balance, send |
| Manager decides | Notice or Today, sees dates, overlap in the team and balance, Approve or Reject with reason |
| HR month end | Pay, New run, warnings, payslip with lines, Approve with explicit confirmation |
| Phone linking | My profile, Link WhatsApp, code with remaining minutes, page changes by itself to "Linked" |

## Navigation

| Group | Entries | Visible to |
|---|---|---|
| Me | Today, Leave, Time, Pay, Expenses, Tasks, Questions, Goals | everybody |
| People | People, Organisation, Calendar | everybody (contents by right) |
| HR | Recruitment, Checklists, Payroll, Announcements, Reports, Set-up | HR, administrator |
| System | WhatsApp, Simulator, Users, Backups, Audit log, Company | administrator |

## Wireframes

Desktop, Today:
```
+-----------+------------------------------------------------------+
| Peoplenest| Good morning, Asha            [notices 3] [AK v]     |
| Today     | +--------------------+ +---------------------------+ |
| Leave     | | Not checked in     | | Waiting for you (2)       | |
| Time      | | [ Check in ]       | | L12 Ravi, 3-5 Mar, 3 days | |
| ...       | +--------------------+ |   [Approve] [Reject]      | |
| People    | | Leave left  12.5 d | +---------------------------+ |
| ...       | +--------------------+ | Away today: Mei, Tom      | |
+-----------+------------------------------------------------------+
```

Phone (below 720 px):
```
+----------------------+
| Today        [3] [AK]|
| Not checked in       |
| [ Check in         ] |
| Waiting for you (2)  |
| ...                  |
+----------------------+
| Today Leave Time More|
+----------------------+
```

Person page: head with initials tile, name, position, status; tabs Overview, Job and pay, Leave, Time, Documents, Tasks, Account. Tabs the viewer may not see are absent.

Simulator:
```
| Writing as: [Demo: Ravi v] |  chat with own and system messages |
| Try: balance, apply leave  |  [ type a message ........ ][Send] |
```

## Design system

**Character**: calm, precise, a little warm. Dark plum navigation, light work area, saffron only for things that wait for somebody.

| Token | Light | Dark |
|---|---|---|
| background | `#F5F3F6` | `#17131A` |
| surface | `#FFFFFF` | `#211B25` |
| sunken | `#EAE6EC` | `#120E14` |
| text / secondary | `#221A26` / `#625867` | `#F0EAF2` / `#B8ADBD` |
| line | `#D9D2DD` | `#3D3444` |
| primary / on primary | `#6A2C63` / `#FFFFFF` | `#E2A8D9` / `#2B0F27` |
| waiting | `#7A4B00` on `#FBEBCB` | `#F2C46B` on `#3A2B0E` |
| good | `#1D6340` on `#DDF1E5` | `#8FD6AE` on `#173526` |
| bad | `#9B2027` on `#FBE3E3` | `#F5A3A3` on `#431C1F` |
| navigation | `#2C1A31` with `#EADFEE` | `#120C15` with `#E3D8E7` |

- **Type**: system face (Segoe UI Variable, system-ui). Sizes 13, 15 (body), 18, 24, 32 px; headings weight 650; numbers in tables with equal width.
- **Spacing**: steps of 4 px; cards 20 px inside, 16 px between; radius 10 px for areas, 6 px for controls.
- **Touch targets**: at least 44 px high on phones, 36 px on desktop.
- **Signature**: the initials tile, a square with one open corner like a nest, whose tone comes from the department.

**Components**: button (primary, normal, quiet, danger), field with label, help and error, date and half-day picker, choice list, table that becomes a card list on phones, status chip (word plus colour), tab bar, dialog, message bar, empty state, person tile, tree, bar with number, month grid, chat.

## States

| State | Behaviour |
|---|---|
| Loading | quiet line at the top after 200 ms, no jumping content |
| Empty | one sentence what belongs here and the button for the next step |
| Error at a field | text below the field, focus moves to the first error |
| Error of the server | message with reference number, entries stay in the form |
| Offline | bar "No connection. Nothing you enter now will be saved." |
| Success | short message bar, announced to screen readers |
| Demo data present | permanent narrow bar "Contains demo data" with link to remove (administrator) |
| Session ended | sign-in page, afterwards back to the same page |

## Responsive behaviour

- from 1080 px: navigation 232 px wide, content up to 1200 px in two columns
- 720 to 1079 px (including 800 px): navigation as a 64 px rail with symbols and labels below, one or two columns
- below 720 px: bottom bar with Today, Leave, Time, More; tables become cards; dialogs fill the screen
- No page scrolls sideways; wide grids such as the calendar scroll inside their own frame.

## Accessibility

Keyboard operation with visible focus, skip link, landmarks, labels for all fields, status never by colour alone, contrast at least 4.5 to 1, reduced motion respected, dialogs keep the focus and close with Escape.

## Print

Payslips print on one A4 or Letter page in black on white, without navigation.

## WhatsApp as an interface

- One reply per message, at most about 900 characters, the most important fact in the first line.
- Menus use numbers `1` to `9`; `0` goes back, `cancel` ends. References such as `L12` can be copied into a reply.
- Sums, dates and days are always repeated before confirmation.
- An error tells what to write instead.
