# Chrome Web Store

What to enter on each tab of the item in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole). Start with [README.md](README.md) for the account and the packages.

## Package

Upload `smartsubmit-<version>-chrome-web-store.zip` from `.output/store/` (made by `npm run zip:store`). It has no manifest `key`: the store gives the item its own ID.

## Store listing

**Title** and **Summary** come from the package (the manifest's `name` and `description`):

> SmartSubmit
>
> Autofill job applications, tailor your resume to each posting, and see where every application went.

**Description:** paste [description.txt](description.txt).

**Category:** Productivity › Workflow & Planning.

**Language:** English.

**Graphic assets**, all in [images/](images):

| Field | File |
| --- | --- |
| Store icon (128×128) | `store-icon-128.png`: 96×96 artwork with 16 pixels of clear space around it, as the store asks |
| Screenshots (up to 5, 1280×800) | `1-autofill.png`, `2-applications.png`, `3-tailor.png`, `4-job-lists.png`, `5-referrals.png`, in that order |
| Small promo tile (440×280) | `promo-small-440x280.png`. Optional, but items without one show up less |
| Marquee promo tile (1400×560) | `promo-marquee-1400x560.png`. Optional; only used if the store features the item |

**Global promo video:** leave empty.

**Additional fields:**

- Homepage URL: `https://github.com/YousifElia/SmartSubmit`
- Support URL: `https://github.com/YousifElia/SmartSubmit/issues`
- Mature content: No

## Privacy practices

**Single purpose description:**

```text
SmartSubmit helps people apply for jobs. It fills in job application forms from the profile, resumes and answers the user saved, tailors a resume to a job posting, and keeps track of the applications the user sends: their steps (which it can update from an email the user chooses), reminders, referrals, and job lists to apply from. Every feature serves applying for jobs.
```

**Permission justifications**, one box each:

`storage`

```text
Keeps everything the user enters in extension storage on their computer: their profile, resumes, saved answers, tracked applications, referrals, the job lists they follow, and settings. SmartSubmit has no server of its own.
```

`unlimitedStorage`

```text
Users keep uploaded resume files (PDF, Word, LaTeX), PDF copies of job postings and a growing history of applications. Together these can pass the default storage quota, and running out would lose the user's data.
```

`activeTab`

```text
Lets SmartSubmit fill in an application on a careers site that isn't one of the application systems it supports, or read the email open on a mail site when the user asks it to update an application from that email: only when the user clicks its toolbar button on that page, and only in that tab.
```

`scripting`

```text
Used with activeTab: when the user clicks the toolbar button on a careers site that isn't covered by the host permissions, SmartSubmit loads its form-filling script, which is part of the package, into that tab. On a mail site, when the user chooses "Update from this email" in the toolbar menu, it runs a function from the package that returns the open message's subject, sender, date and text, so the menu can suggest a status change for the application it is about. Nothing of the email is stored or sent anywhere. No remote code is run.
```

`alarms`

```text
Runs the periodic tasks the user turns on: encrypted sync every 15 minutes (only if they set up sync), checking the GitHub job lists they follow (every hour by default), and looking for due reminders every 30 minutes (only if reminders are on).
```

`clipboardWrite`

```text
Copies text when the user presses a Copy button: the tailoring prompt to paste into claude.ai, a resume as LaTeX, a referral request to send, the setup command for a local AI model, or a generated password for a job-site account.
```

`notifications` (optional permission)

```text
Asked for only when the user turns on notifications for new jobs on the lists they follow, or reminders to follow up on applications and about upcoming interviews. Never asked for otherwise.
```

**Host permission justification:**

```text
Job application systems (*.greenhouse.io, jobs.lever.co, jobs.eu.lever.co, jobs.ashbyhq.com, *.myworkdayjobs.com, *.myworkdaysite.com, *.icims.com, jobs.smartrecruiters.com, careers.smartrecruiters.com, apply.workable.com): SmartSubmit shows its panel on their application pages so the user can fill in the form, and reads the job posting there to save it to the user's tracker. The wildcards are there because each employer has its own subdomain on these systems.

localhost and 127.0.0.1: to reach an AI model server the user runs on their own computer (Ollama, LM Studio and similar), to tailor resumes and draft answers.

Optional *://*/*: requested at runtime, only for the one address involved, when the user sets up an online AI model with their own key: Google Gemini, OpenRouter, the Claude API, or the address of another service or server they enter. Never requested otherwise.
```

**Are you using remote code?** No, I am not using remote code.

**Data usage.** Tick these. The store counts data an extension handles even when it stays on the device, which is where all of it stays unless the user turns on sync, or uses an online AI model they set up:

| Data type | Tick | Why |
| --- | --- | --- |
| Personally identifiable information | Yes | The profile and resumes: name, address, email, phone, work and education history. Also imported LinkedIn connections |
| Health information | Yes | The optional disability self-identification answer |
| Financial and payment information | No | Nothing of the kind (salary expectations aren't payment data) |
| Authentication information | Yes | The saved Workday and iCIMS job-site password, and the sync sign-in |
| Personal communications | Yes | Only when the user asks: it reads the one email open on a mail site, or pasted into the dashboard, on their computer, to update an application's status. Nothing of the email is stored or sent anywhere |
| Location | No | Only the address the user types into their profile, counted above |
| Web history | Yes | The addresses of the job postings in the tracker |
| User activity | Yes | It notices the press of an application's submit button, to mark it applied, and reads answers typed into questions it didn't know, to offer to save them |
| Website content | Yes | The text of job postings and application questions |

Tick all three certifications. All three are true:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** `https://github.com/YousifElia/SmartSubmit/blob/main/PRIVACY.md`

**Test instructions** (if the dashboard offers the field):

```text
No account or sign-in is needed. After installing, a setup page opens: skip it, or paste any resume text. Open any job application on job-boards.greenhouse.io or jobs.lever.co, and the SmartSubmit panel appears at the right edge; press Autofill. SmartSubmit never submits a form. On other careers sites, click the toolbar button. The dashboard's Applications page lists the jobs it tracked; its "Update from an email" button reads a pasted recruiter email (for example a rejection) and suggests the status change, which applies only when confirmed. The toolbar button offers the same for an email open in Gmail, Outlook or Yahoo Mail. On the Applications page, open a job and choose Tailor a resume to see the posting's keywords the resume is missing; ticking some and pressing "Just add ..., no AI" needs no model. Sync and AI are optional and need the user's own Supabase project, or their own API key or local model; everything else works without them.
```

## Distribution

- Payments: free.
- Visibility: Public. (Choose Unlisted first if you'd like to try the store version yourself before anyone can find it.)
- Regions: all.

## After you submit

Review usually takes a few days. Broad host permissions can send an item to a longer, in-depth review. You get an email either way. If the item is rejected, the email names the policy, and the fix is usually a clearer justification or a change to the listing text.

Once it's published, the listing's address includes the item's new ID. A copy installed from GitHub has a different ID, and so a separate data store. Move your data with sync or a backup file: see [README.md](README.md).
