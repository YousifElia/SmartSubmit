# Firefox Add-ons

What to enter when submitting SmartSubmit on [addons.mozilla.org](https://addons.mozilla.org/developers/) (AMO). Start with [README.md](README.md) for the account and the packages.

## Upload

1. **Submit a New Add-on** → **On this site** (a listed add-on).
2. Upload `smartsubmit-<version>-firefox-addons.zip` from `.output/store/` (made by `npm run zip:store`).
3. **Compatibility:** Firefox. Tick Firefox for Android too only after trying it on a phone.
4. **Do you need to submit source code?** Yes. The package is bundled and minified, so the reviewers rebuild it from the source. Upload `smartsubmit-<version>-firefox-sources.zip` from the same folder.

The add-on's ID is fixed in the manifest: `smartsubmit@yousifelia.github.io`. If you've already uploaded that ID to AMO before (for example, to sign a copy for yourself), add this version to that add-on instead of creating a new one.

## Describe the add-on

**Name:** SmartSubmit (from the package).

**Add-on URL:** `https://addons.mozilla.org/firefox/addon/smartsubmit/` if it's free.

**Summary** (205 of 250 characters):

```text
Fill in job applications on Greenhouse, Lever, Workday, iCIMS and more, tailor your resume to each posting without inventing anything, and see where every application went. Your data stays in your browser.
```

**Description:** paste [description.txt](description.txt).

**Categories:** Other. AMO has no productivity category, and the rest (Shopping, Tabs, Web Development and so on) would mislead.

**Tags:** none. AMO only offers a fixed list (ad blocker, VPN, YouTube and the like), and none of them apply.

**Support email:** optional, and shown publicly. Leave it empty, or use an address you're happy to publish.

**Support website:** `https://github.com/YousifElia/SmartSubmit/issues`

**Homepage:** `https://github.com/YousifElia/SmartSubmit`

**License:** MIT.

**Privacy policy:** yes. Paste `privacy-policy.txt` from `.output/store/`: it's [PRIVACY.md](../PRIVACY.md) as plain text, since AMO shows a policy exactly as typed.

**This add-on is experimental:** no. **Requires payment, non-free services or software, or additional hardware:** no. Sync uses a Supabase project the user makes, and AI uses free software on the user's computer or an online service with the user's own key (free ones are offered), all optional.

**Screenshots** (1280×800), from [images/](images), with these captions:

| File | Caption |
| --- | --- |
| `1-autofill.png` | Fill in an application on any careers site. You check every field before you submit. |
| `2-applications.png` | See where every application went, from applying to the offer. |
| `3-tailor.png` | Tailor your resume to a posting. What your resume doesn't show is listed for you, never invented. |
| `4-job-lists.png` | Follow job lists on GitHub and see what's new. |
| `5-referrals.png` | See who you know at the company, the best placed to refer you first. |
| `6-what-works.png` | See what works, and how long replies take. |
| `7-reminders.png` | Reminders to follow up, and the day before an interview. |

The icon comes from the package.

## Notes to Reviewer

```text
BUILD
The source package is everything needed. On Ubuntu 24.04 with Node 24 and npm 11 (also checked with Node 22 and npm 10):
  npm ci
  npm run zip:firefox
This writes .output/smartsubmit-<version>-firefox.zip (unpacked in .output/firefox-mv3/), identical to the uploaded package: I checked by rebuilding from the source package in a fresh folder. No .env file or secrets are needed. README.md has the same steps under "For Firefox Add-ons reviewers".

WXT (Vite and Rollup) bundles and minifies the code. Nothing is obfuscated, and there's no remote code. addons-linter reports 0 errors and 11 warnings, all inside bundled libraries: React DOM's innerHTML handling (in chunks/react-*.js, and in the content script, which bundles React), pdf.js and its worker, zod's check for whether eval is allowed (in a try/catch; zod falls back when the extension's CSP blocks it), and core-js and function-bind feature detection. SmartSubmit's own code (src/) uses no eval, new Function or innerHTML.

TESTING
No account is needed. After installing, a setup page opens: skip it, or paste any resume text. Open any job application on job-boards.greenhouse.io or jobs.lever.co and a panel appears at the right edge; press Autofill. SmartSubmit never submits a form. On other careers sites, click the toolbar button. The dashboard's Applications page lists the jobs it tracked; its "Update from an email" button reads a pasted recruiter email (for example a rejection) and suggests the status change, which applies only when confirmed.

DATA
Everything stays in extension storage. Data leaves the browser only if the user sets up sync, to a Supabase project the user creates (this version has no server set), or sets up an online AI model with their own key (Google Gemini, OpenRouter, the Claude API, or another address they enter; src/core/ai). Both ask for Firefox's data consent first: data_collection_permissions has required "none" and optional personallyIdentifyingInfo and websiteContent, requested in src/core/consent.ts. A model on localhost receives requests without leaving the computer. Job postings are read from the page, or from Greenhouse's and SmartRecruiters' public job APIs. Job lists the user follows are downloaded from raw.githubusercontent.com. Email is read only when the user asks: on a mail site, choosing "Update from this email" in the toolbar popup runs a function from the package in that tab (activeTab, scripting.executeScript; src/background/email.ts) that returns the open message's text, and the popup suggests a status change. Nothing of the email is stored or sent anywhere, so no data consent is involved.

PERMISSIONS
The optional host permission *://*/* is requested only for the single origin of the online AI service or server the user chose. The optional notifications permission is requested only when the user turns on notifications for new jobs or reminders.
```

## After you submit

Automated checks run first. A person may also review the add-on and its source, which can take from a few days to a few weeks. If they ask for changes, you'll get an email, and you reply through the Developer Hub.
