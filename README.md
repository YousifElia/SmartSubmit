# SmartSubmit

A Chrome and Firefox extension that fills in job applications for you, remembers how you answered questions it hadn't seen before, keeps as many resumes as you like, checks your resume against each posting's keywords, and tailors it to the job with a free AI model, Claude, or a model running on your own computer.

Your data stays in your browser. Sync between browsers is optional and end-to-end encrypted, through a server you control. SmartSubmit never submits an application for you.

## What it does

- **Set up once.** On install, a guided setup starts from your resume and fills in what it can: contact details, every job and school, skills and the languages you speak. You check them, then add Canadian and U.S. work authorization, common answers (salary, start date, notice period) and, if you choose, voluntary demographic answers. Every step can be skipped and edited later, and **Fill from resume** on the Profile page reads a resume into it again at any time, adding what's missing or replacing.
- **Job site accounts.** Workday and iCIMS make you open an account with each employer. Save the email and password you use for them (there's a generator) and SmartSubmit fills their sign-in and create-account pages.
- **Resumes.** Paste text or upload PDF, Word or LaTeX (`.tex`) files, as many as you like, with one marked as the default. Each is split into editable sections, so everything works without any AI. A LaTeX resume is read for the text it prints, including the commands it defines for itself and the moderncv and awesome-cv classes; applications then get a PDF built from its sections.
- **Autofill.** On a supported application a small panel appears at the edge of the page. Press **Autofill** and it fills what it knows, attaches your resume, and colour-codes every field: filled, worth checking, or needs your answer. Sections that list jobs, schools or languages one block at a time get a block for each of yours, each filled in; skills and "which languages do you speak?" questions are answered too, and a box for pasting your resume gets its text. On any other site, click the toolbar button to run it on the current page.
- **Learning.** When you answer a question SmartSubmit didn't know, the panel offers to remember it. Next time the same question is filled for you; a similar one is filled and flagged for you to check. On forms that run over several steps, answers from earlier steps stay on offer.
- **Tailoring.** On any application, press **Tailor** beside Attach in the panel to rewrite the attached resume around that job's keywords and qualifications, then attach the result in one click. (The Applications page has a fuller version, with an editor.) It works with:
  - **Claude**, by copy and paste: SmartSubmit prepares the prompt and opens claude.ai (or paste it into Claude in Chrome's side panel); you paste the reply back. No API key, no sign-in.
  - **A free online model**, automatically, with your own free key from [Google AI Studio](https://aistudio.google.com/apikey) (Gemini) or [OpenRouter](https://openrouter.ai/settings/keys).
  - **A local model** through [Ollama](https://ollama.com) or any OpenAI-compatible server (LM Studio, llama.cpp, vLLM, Jan), automatically.
  - **Any API you pay for**: the Claude API, or anything with an OpenAI-style API (OpenAI, Groq, Mistral and others).

  Or no AI at all: tick the missing keywords you have, and SmartSubmit adds them to your skills.

  Tailoring works from the posting's keywords, which you see before it runs: what your resume shows of them comes first, in the posting's words (a resume that says "Postgres" says "PostgreSQL" for a posting that does). Either way you review every change, and which keywords it gained or lost, before a PDF is built. Tailoring may reorder, rephrase and trim what is in your resume. Anything the job asks for that your resume doesn't show is listed as a gap, never written in; a check removes invented employers, titles, skills and numbers.
- **Keywords and rating.** For every posting, SmartSubmit compares its keywords with the resume you're using: what it shows, what it's missing (required first), and a rating out of 100 with what to fix first. The rating looks at the job's keywords, results with numbers, how bullets open, sections and dates, contact details, length and wording. It is SmartSubmit's own, worked out on your computer; employers don't see or use it.
- **LaTeX.** Take any resume or tailored version as LaTeX, to copy or download. If you give SmartSubmit your own `.tex` file, the new keywords and reworded bullets go into it and the rest of the file stays as you wrote it; anything it can't place is listed for you to do by hand. Otherwise you get a one-column template that compiles with pdfLaTeX.
- **Job tools.** A keyword match score for each job, a PDF copy of the posting, and an application tracker with CSV export. Mark each application as it moves along: applied, OA, recruiter screen, 1st to 4th interview, offer received, then accepted or declined, or rejected, no answer or withdrawn. An OA and a recruiter screen can come in either order, and both are kept. SmartSubmit notes the date of each step, and of how it ended, and you can change any of them in the job's details when it happened on another day.
- **Where your applications went.** A Sankey diagram at the top of the Applications page follows every application from applying, through the OA, the recruiter screen and each interview round, to an offer, and shows where each one stopped: rejected, no answer or withdrawn. Point at a step or a band for its numbers, or switch to a table of the same figures. An application with no reply yet shows as waiting, and counts as no answer once it has waited four weeks (choose two weeks to twelve, or only when you mark it). "Hide unanswered" leaves out the applications that never heard back, so the steps after them get the room. Click a step, a band or a table row to list exactly those applications below, such as the ones rejected after the OA. Look at all of them, or only those sent in the last 30 days, the last 3, 6 or 12 months, this recruiting season (since August 1st) or since a day you pick. "Save image" downloads a picture of the chart to share: it shows the steps and counts, never a company or a job.
- **What works, and how long it takes.** Below the chart, see how far your applications got side by side: with a referral or without, with each resume or a tailored one, by job site, or by match score. Each group shows how many got an OA, an interview and an offer, and clicking one lists its applications. Next to it are the typical days to a first reply, from the 1st interview to an offer, and from applying to an offer, worked out from the dates of each step.
- **Reminders.** Turn them on in Settings and SmartSubmit reminds you, with a notification from your browser, to follow up on an application that has had no reply for a week (or 5 to 21 days), and the day before an interview, recruiter screen or OA you've put a day ahead for in its details. Each comes once, never at night (only from 8 in the morning to 9 at night), and clicking it opens the application. They come from the browser you turn them on in, while it's open; nothing is sent anywhere.
- **Updates from email.** Open an email about an application in Gmail, Outlook or Yahoo Mail, click SmartSubmit's toolbar button and choose **Update from this email**. SmartSubmit reads that one message on your computer, works out which application it's about and what it says (a rejection, an online assessment, a recruiter screen, an interview, an offer, or that your application arrived), and suggests the change, with the interview's day and time when it gives one, so a reminder comes the day before. You see the sentence it went by, and you can pick another application, status or day. Nothing changes until you press **Update application**. For a mail app outside the browser, paste the email into **Update from an email** on the Applications page. It never reads your inbox by itself, and keeps nothing of the email. It reads English emails.
- **Job lists on GitHub.** Follow the lists of openings people keep on GitHub (SimplifyJobs' internship and new-grad lists, and others laid out the same way): paste the repository, or a link to the file or folder with the list. SmartSubmit checks every hour unless you choose otherwise (from every 15 minutes to once a day), shows what's new since you last looked, and keeps a count on its toolbar button. Narrow each list by role, place and words to leave out, and hide roles that need U.S. citizenship or won't sponsor a visa. Notifications for new jobs are there if you want them. Track a posting in one click and it joins your applications.
- **Referrals.** Connect LinkedIn by importing the copy of your connections that LinkedIn gives you (LinkedIn has no sign-in that shares them, and forbids extensions that read them off its pages). Search everyone you know, see which of your open applications you can ask someone about, and for each job the people you know at that company, the best placed to refer you first. Job lists and applications show how many people you know there too. Your model can weigh their job titles against the posting and write the request (it sees job titles, never names); a plain template works without one. When you know nobody there, it offers LinkedIn searches to open yourself. Everyone you ask, at every company, is kept on a list with where it stands.
- **Who to put, by company.** The Referrals page shows who to name at each company, and looks it up as you type a company's name, however it's written ("Acme Robotics, Inc." finds "Acme Robotics"). When an application asks who referred you, SmartSubmit fills in that person and their email, and answers "Were you referred?" and "How did you hear about us?" to match. Someone is named only once you've marked them as having agreed to refer you, or having done it.
- **Sync.** Optional. An account on your own [Supabase](https://supabase.com) project keeps everything: about you, links, education, experience, skills and languages, your resumes and their files, every application, saved answers, tailored resumes, referrals, the job lists you follow and your job site sign-in. Sign in on any browser and it all comes back; the Sync page lists what the account holds. Everything is encrypted in the browser first.

## Supported application systems

The panel appears by itself on these sites. Anywhere else, the toolbar button runs the generic engine, which works from the wording of each question.

| System | Addresses | How it was built and tested |
| --- | --- | --- |
| Greenhouse | `*.greenhouse.io`, including embedded forms | From the live public forms; tested on faithful replicas |
| Lever | `jobs.lever.co`, `jobs.eu.lever.co` | From the live public forms; tested on faithful replicas |
| Ashby | `jobs.ashbyhq.com` | From the live public forms; tested on faithful replicas |
| Workday | `*.myworkdayjobs.com`, `*.myworkdaysite.com` | Job capture checked against live postings. The application sits behind an account with each employer, so the form support is built from Workday's public pages and tested on a replica |
| iCIMS | `*.icims.com` | Job capture checked against live postings. The application sits behind an account with each employer; built from the public pages and tested on a replica |
| SmartRecruiters | `jobs.smartrecruiters.com` | Job capture checked against live postings. The application page blocks automated visits, so the form support is tested on a replica |
| Workable | `apply.workable.com` | Built from Workable's known page structure and tested on a replica; not yet checked against the live site |

The four systems in the lower rows are the least proven. If something is missed or filled wrongly there, please [open an issue](https://github.com/YousifElia/SmartSubmit/issues) with the system's name and the question's wording.

## What it will never do

- Submit an application, or press a submit button.
- Fill a CAPTCHA, or a field hidden from people (a spam trap).
- Fill a password anywhere but a password box on the sign-in and create-account pages of Workday and iCIMS, and there only with the job site password you saved, only when you press Autofill.
- Visit or read LinkedIn for you, or send a message. Referral requests are yours to copy and send.
- Name someone as referring you unless you marked them as having agreed to, or having done it, at that company.
- Tick an agreement, consent or certification box, or sign anything, even from an answer you saved before.
- Drive claude.ai in any way. The Claude handoff is you pasting and copying.
- Invent experience when tailoring.

## Install

Pre-built extensions are attached to each [release](https://github.com/YousifElia/SmartSubmit/releases), or build your own (below).

**Chrome, Edge, Brave**

1. Unzip `smartsubmit-<version>-chrome.zip`.
2. Open `chrome://extensions`, turn on **Developer mode**, and choose **Load unpacked**.
3. Select the unzipped folder. The setup opens in a new tab.

To update, unzip the new version anywhere (over the old folder is simplest) and load it, or press the reload button if it went over the old folder. From 0.2.1 on, SmartSubmit keeps the same extension ID (`henggcjkamgnddjcjhfnfbgfecmankpd`) whichever folder it is loaded from, so its data stays. Earlier versions took their ID from the folder: loading one from a new folder started empty. If that happened to you, sign in to sync on the copy that has your data first, then on the new one.

**Firefox 140 or later**

Release versions of Firefox only install extensions signed by Mozilla. Until SmartSubmit is listed on addons.mozilla.org:

- To try it: open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and pick `manifest.json` inside the unzipped `smartsubmit-<version>-firefox.zip`. It stays until Firefox restarts.
- To keep it: use Firefox Developer Edition or Nightly with `xpinstall.signatures.required` set to `false` in `about:config`, or sign your own copy with [`web-ext sign`](https://extensionworkshop.com/documentation/develop/web-ext-command-reference/#web-ext-sign).

Firefox asks for your permission before SmartSubmit sends any of your data off your computer. That only happens if you turn on sync, or set up an online AI model.

## Choosing a model

| | Cost | What it takes |
| --- | --- | --- |
| Google Gemini | Free tier | A key from [Google AI Studio](https://aistudio.google.com/apikey), no card. On the free tier Google uses what is sent to improve its products, and people may read it. For adults only; Google's [terms](https://ai.google.dev/gemini-api/terms) have separate rules for the EEA, Switzerland and the UK |
| OpenRouter | Free models, about 50 requests a day | A key from [OpenRouter](https://openrouter.ai/settings/keys). Free models may keep what they are sent |
| Ollama | Free, private | About 8 GB of memory; steps below |
| Claude, copy and paste | Your claude.ai plan, free or Pro | Nothing to set up |
| Claude API | Billed per use | A key from the [Claude Console](https://platform.claude.com). A Claude Pro plan doesn't include it, and Anthropic doesn't let other apps sign in with one |
| Another API | Depends | Its address and a key |

Online models get the posting and your resume's sections, without your name, email, phone or links. Keys stay on the device: they are never synced or put in a backup.

### A model on your computer

The AI page in SmartSubmit walks through this step by step, with the exact commands for macOS, Windows and Linux. In short: install [Ollama](https://ollama.com/download), download a model (`ollama pull qwen2.5:7b`, or `llama3.2:3b` on a computer with 8 GB of memory or less), allow SmartSubmit as below, and choose the model on the AI page.

SmartSubmit talks to Ollama at `http://localhost:11434`. Ollama only answers browser extensions you allow, so set this once and restart Ollama:

```
OLLAMA_ORIGINS=chrome-extension://*,moz-extension://*
```

The AI page in SmartSubmit shows the exact command for macOS, Windows and Linux, checks the connection, and lists your models. A model of 7 billion parameters or more gives noticeably better tailoring than smaller ones. Any OpenAI-compatible server works too; servers on another machine need a one-time permission.

## Sync server

SmartSubmit has no server of its own. Sync runs through a free Supabase project that you create, and that project only ever receives encrypted data.

1. **Create a project** at [supabase.com](https://supabase.com) (the free plan is enough).
2. **Create the tables.** In the dashboard's SQL editor, run the files in [`supabase/migrations`](supabase/migrations) in order. With the [Supabase CLI](https://supabase.com/docs/guides/cli) instead: `supabase link --project-ref <your-ref>`, then `supabase db push`.
3. **Emails: little to set up for a server that is just for you.** Supabase's built-in email sender works as it is. Its emails carry a link, not a code, and SmartSubmit takes the link:
   - **New account:** open the link in the confirmation email, come back and press **Continue**. Or paste the link into SmartSubmit instead of opening it.
   - **Forgotten password:** copy the link from the reset email (right-click it, **Copy link address**) and paste it into SmartSubmit. Don't open it, because it works only once. If you did open it, paste the address of the page it opened instead.

   After checking a link, Supabase opens the project's **Site URL**. Set it to `https://yousifelia.github.io/SmartSubmit/confirmed/` (in the dashboard: **Authentication**, **URL Configuration**, **Site URL**), and the page says your email is confirmed, or how to finish a password reset. That page is static and sends nothing anywhere; its source is in [`site/`](site), and you can host your own copy. With any other Site URL the page may not load, which is harmless: the address is confirmed all the same.

   The built-in sender only delivers to members of your Supabase organization, sends two emails an hour, and doesn't let you change the emails' wording.
4. **If other people will use the server,** connect a mail service of your own (custom SMTP) in the project's Authentication settings. That lifts both limits and unlocks the email templates. You can then replace **Confirm signup** with [`supabase/templates/confirmation.html`](supabase/templates/confirmation.html) and **Reset password** with [`supabase/templates/recovery.html`](supabase/templates/recovery.html), so the emails show a code to type in. (`supabase config push` applies [`supabase/config.toml`](supabase/config.toml), templates included, if you use the CLI.)
5. **Connect SmartSubmit.** On the Sync page, enter the project URL and its publishable (anon) key; the dashboard's **Connect** button shows both. They are public by design: your data is protected by your account and by its encryption. To build them into your own copy instead, put them in `.env.production.local` (see [`.env.example`](.env.example)).

Supabase's security advisor flags `public.delete_account()` because it runs with elevated rights. That is intended: it lets a signed-in person delete their own account, and only that.

### How sync protects your data

- Your password never leaves the browser. It is stretched with PBKDF2-SHA-256 (600,000 rounds) into two keys. One is what the server sees as your password. The other encrypts ("wraps") a random 256-bit data key, which is stored on the server only in wrapped form.
- Each record (profile, resume, application, saved answer, tailored resume, referral, job list followed, job site sign-in) and each uploaded file is encrypted with AES-GCM under keys derived from that data key. Kept off the server: your LinkedIn connections (other people's details), what each browser found on the job lists you follow, and each browser's settings. Records are stored under an opaque address (an HMAC of their name), so the server can't tell what kind of thing each one is.
- The newest change to a record wins, decided in the database so that an older copy can never overwrite a newer one.
- **If you forget your password,** your synced data can be recovered only from a browser that is still signed in: reset the password there and the data is kept. Resetting from anywhere else starts the cloud copy again from that browser.
- The server can see how many records you have, their sizes, when they changed, and your email address. It can't read any of their content.

## Privacy

See [PRIVACY.md](PRIVACY.md). In short: everything stays in your browser unless you turn on sync (encrypted, to your own server) or set up an online AI model. There is no analytics, no tracking, and no server run by SmartSubmit.

## Building from source

Needs Node.js 22 or later.

```
npm install
npm run build          # Chrome → .output/chrome-mv3
npm run build:firefox  # Firefox → .output/firefox-mv3
npm run zip:all        # both, as zips in .output/
```

`npm run dev` and `npm run dev:firefox` start a browser with the extension loaded and reload it as you edit.

### For Firefox Add-ons reviewers

The Firefox package is built from this source package with:

```
npm ci
npm run zip:firefox
```

The package is `.output/smartsubmit-<version>-firefox.zip`, and its files are in `.output/firefox-mv3/`. They match the submitted add-on exactly. This was checked on Ubuntu 24.04 with both Node.js 22.23 / npm 10.9 and Node.js 24.24 / npm 11.21: each gave identical files. No `.env` file, environment variable or other setup is needed. The store version has no built-in sync server; people who want sync enter their own.

WXT (Vite and Rollup) bundles and minifies the TypeScript in `src/`; nothing is obfuscated. The third-party code comes from npm, at the versions pinned in `package-lock.json`.

### Store packages

`npm run zip:store` builds what goes to the stores the same way, from the source package in a fresh folder, and puts it in `.output/store/`:

- `smartsubmit-<version>-chrome-web-store.zip`: without the manifest `key`, which the Chrome Web Store refuses on a new item. The store gives the extension its own ID.
- `smartsubmit-<version>-firefox-addons.zip`, and `smartsubmit-<version>-firefox-sources.zip` to upload with it.
- `privacy-policy.txt`: [PRIVACY.md](PRIVACY.md) as plain text, for the Firefox Add-ons form.

The listing texts, privacy answers and pictures are in [`store/`](store).

## Tests

```
npm run typecheck
npm test               # unit tests (Vitest)
npm run test:e2e       # end-to-end tests in Chromium with the built extension (Playwright)
npm run lint:firefox   # Mozilla's linter, on the Firefox build
```

The tests that check generated PDFs read them with `pdftotext`, a separate program from [Poppler](https://poppler.freedesktop.org): install it with `sudo apt-get install poppler-utils` on Debian or Ubuntu, or `brew install poppler` on macOS.

The end-to-end tests serve replica application forms at the real systems' addresses, so the extension's own site detection is exercised, and they never reach the real sites. Two suites need outside services and are skipped unless configured:

- `tests/e2e/real-model.spec.ts` runs tailoring through a real local model (`SS_REAL_MODEL_PROVIDER`, `SS_REAL_MODEL_URL`, `SS_REAL_MODEL`).
- `tests/live/sync.live.test.ts` (`npm run test:live`) and `tests/e2e/sync.spec.ts` run sync against a real Supabase project. They need a confirmed test account; [`scripts/live-test-account.mjs`](scripts/live-test-account.mjs) prints the sign-in secret its password must be set to. Both tests delete the account when they finish.
- `tests/live/emailLinks.live.test.ts` (also `npm run test:live`) checks that a sign-up and a password reset can be finished from the links in Supabase's emails, without sending any. [`scripts/live-link-accounts.mjs`](scripts/live-link-accounts.mjs) writes the SQL that creates its test accounts, which the tests delete as they finish.

## Project layout

```
src/
  entrypoints/   background script, content script (panel), dashboard, popup
  background/    message handlers: data, files, PDFs, jobs, AI, sync, job lists
  core/
    autofill/    field discovery, classification, answers, filling, site adapters
    jobs/        posting capture, keyword matching, statuses and steps, CSV, the applications flow
    resume/      PDF, Word and LaTeX reading, section detection, resume to profile
    referrals/   LinkedIn's connections export, matching companies, asking for a referral
    feeds/       reading job lists on GitHub, spotting new postings
    pdf/         resume and posting PDFs
    ai/          prompts, schemas, providers, the truthfulness check
    sync/        encryption, accounts, the sync engine, the Supabase backend
    storage/     the local record store
  ui/            shared dashboard components, and the layout of the Sankey diagram
supabase/        database migrations, email templates, CLI config
site/            the GitHub Pages site: the page the sync emails' links open
tests/           unit, end-to-end and live tests, replica forms
```

## License

[MIT](LICENSE). SmartSubmit is not affiliated with any of the application systems it supports, or with Anthropic, Ollama or Supabase.
