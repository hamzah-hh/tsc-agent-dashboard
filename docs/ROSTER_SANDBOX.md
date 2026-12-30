# Roster sandbox

A full copy of the dashboard on your PC with a made-up team, for testing every roster screen as an agent, a TL or a manager. Nothing in it touches the live dashboard.

## Start and stop

```
npm run sandbox
```

Open http://localhost:3100. Sign in with the picker (no Google needed). Ctrl+C stops it and forgets everything; starting it again gives a fresh team.

## Who is in it

| Team | People |
|---|---|
| Store, Andheri (TL Tara) | Riya, Aman, Neha, Karan, Pooja |
| Store, Bangalore (TL Bela) | Kavya |
| HO, Dighe (TL Hari) | Ravi, Sara, Imran, Meera |
| Pre Sales, Dighe (TL Prem) | Tina, Vikram |
| Others | Maya (Manager), Ash (Super Admin), Tanvi (Trainer), Vani (sees only the private Cohort report) |

What is already there when it starts:
- A pay cycle from 25 Nov, staffed time from 25 Nov to yesterday (so P / HD / A / UPL marks show), and one past weekly off a week for everyone.
- Next week: Aman, Neha and Karan have Mon, Tue and Wed off (the Store team's limit is 1 a day, so Riya sees those days Full); Ravi and Sara have Thu and Fri; Pooja has asked for leave the week after.
- Shift times for the Store and Pre Sales callers for the next two weeks.
- Allowances: Karan has used all 13 weekly offs of 25 Nov – 24 Feb and Pooja all 4 planned leave days of 25 Nov – 24 Jan, so both see a booking refused; their TL Tara can still add days for them.
- Optional holidays: five listed days (three in the next month, Makar Sankranti and Holi 2027) that agents can ask for; Ash (Super Admin) can change the list in Admin > Rostering.
- Cohort report: Vani sees 70 days of made-up cohort and company sales, and this month's projection.
- Trainings: Tanvi (trainer) has uploaded three PKTs: "Mattress basics" (HO and Store, open, 10 minutes; Aman passed, Neha did not, Ravi left the page), "Pillow range" (Pre Sales only) and "Recliners" (opens in 3 days). Riya has a PKT to take.
- Swap codes: everyone except Riya and Ravi has set up Google Authenticator. Riya and Ravi can try the setup themselves.

## The purple sandbox bar (bottom left)

- **Switch**: become someone else (an agent, their TL, the manager) without signing out.
- **Codes**: every agent's current 6-digit swap code, standing in for their phone. Use it when a swap asks for a colleague's code, or to finish your own setup ("setting up" code).

## A walk through as an agent (Riya)

1. Roster tab: past days show P / HD / A / UPL; next week shows Full on Mon to Wed.
2. Tap Thu next week, Take weekly off: confirmed at once.
3. Swap it: WO Swap, pick Aman, his day (Mon), and his code from the Codes button. Switch to Tara (TL) to approve it.
4. Try a Saturday, a second weekly off in a week, planned leave, cancelling: each goes to the TL.
5. Switch to Tara to approve, reject, correct past days and set shift times; switch back to see what Riya is told.

## How it is kept apart from the live app

`scripts/sandbox.ts` blanks the database settings before anything loads, keeps all data in memory (DB_MODE=local and an in-memory Postgres for the roster), and replaces Google sign-in with the picker (`src/sandbox/fakeFirebaseAuth.ts`, used only by the sandbox). Push notifications are off. The live build never includes these files.

Limits: the clock is the real one (to test the 6 PM cut-off, use the sandbox after 6 PM); no phone notifications; codes come from the sandbox bar instead of the Google Authenticator app.

## Opening a person directly

Add `?as=<email>` to the address to sign in as that seeded person, and `&theme=light` or `&theme=dark` to pick the theme. A hash opens an agent tab: `#roster`, `#trainings`, `#revenue`, `#calls`, `#breaks`, `#rawData`. Example: http://localhost:3100/?as=riya@sandbox.local&theme=light#roster (used for the agent guide screenshots).
