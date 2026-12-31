# SmartSubmit privacy policy

_Last updated: December 31, 2026_

SmartSubmit is a browser extension that fills in job applications and keeps track of them. It is open source, and it has no server, analytics or tracking of its own. Its developer receives none of your data.

## What it stores, and where

Everything you enter is stored in your browser's extension storage on your computer: your profile, resumes (and the files you upload), answers you choose to save, tailored resumes, the jobs in your tracker (each posting's address and text, and the dates of each step), your referrals, and the job lists you follow with what was found on them. Settings (such as your AI choice and its API key, your sync server's address, and your reminders) also stay on that browser: an API key is never synced or put in a backup file.

On an application page, SmartSubmit notices when you press the form's submit button, to mark the job as applied, and reads the answers you type into questions it didn't know, to offer to remember them. It doesn't record anything else you do there, or anywhere else.

SmartSubmit reads an email only when you ask it to, to update an application from it. You ask by choosing **Update from this email** in its toolbar menu while an email is open on a mail site, or by pasting an email into the Applications page. It then reads that one email on your computer: the open message (or the text you selected), not the rest of your inbox or the earlier emails it quotes. It works out which application the email is about and what it says, such as a rejection or an interview invitation, and suggests a change. Nothing changes until you confirm it. Nothing of the email is kept or sent anywhere: only the change you confirm, the status and its date, is saved, like any change you make yourself. SmartSubmit never reads your email by itself, and has no access to your mail account.

Your profile can hold answers to the voluntary self-identification questions many applications ask, such as gender, race or ethnicity, veteran status and disability status. They are optional. SmartSubmit enters them only into those questions on an application form, and you can stop it from filling them under **Fill voluntary demographic questions** in Settings.

You can export everything as a backup file, and delete all of it, from SmartSubmit's Settings page. Uninstalling the extension deletes it too. If you use sync, deleting your sync account (on the Sync page) deletes everything on the sync server.

## What leaves your browser, and only when you choose

- **Filling a form.** Your answers are entered into the application page you are on, when you press Autofill (or, if you turn it on, when a form is detected). They are sent to that employer only when you submit the application yourself.
- **Reading a job posting.** On a supported application page, SmartSubmit reads the posting from the page, or from the public job data the application system publishes (for example Greenhouse's job board API or SmartRecruiters' posting API). These requests carry nothing about you.
- **Sync, if you turn it on.** Your data is encrypted in your browser and sent to the sync server you chose: a Supabase project you control. SmartSubmit doesn't run a sync server, and the versions in the Chrome Web Store and on Firefox Add-ons come with none set. The encryption key is derived from your password and never leaves your browser, so the server can't read your data. It does see your email address (your sign-in), and how many records you have, how big they are and when they changed.
- **An online AI model, if you set one up.** None is set up to begin with. You can choose Google Gemini, OpenRouter, the Claude API (Anthropic) or any other service, with your own key. SmartSubmit then sends requests straight to the service you chose, only when you press a button that uses it, and that service's own terms and privacy policy apply. What is sent:
  - to tailor a resume: the job's posting, and your resume's sections (education, experience, projects, skills) without your name, email, phone number, location line or links;
  - to draft an answer: the question, the posting and your resume's text, with your name, email addresses and phone numbers taken out;
  - to read a resume's sections with AI: the resume's text, with email addresses and phone numbers taken out;
  - for a referral request: the posting, a few of your skills, your first name to sign with, and the job title of the person you're asking and how you know them, if you noted it. To suggest who to ask, it is given the job titles of the people you know at the company. Their names are never sent: the message greets "[FIRST_NAME]", which SmartSubmit fills in itself.

  Your resume can still say who you are in other ways, such as where you worked. **On Google Gemini's free tier, Google uses what is sent to improve its products and people may read it,** and free models on OpenRouter may keep it too: SmartSubmit says so where you choose them. With Ollama or another server on your computer (`localhost`), nothing leaves your computer. Your browser asks for your permission before SmartSubmit can reach an online model, and Firefox also asks before sync or such a model receives anything.
- **Your job site password.** The email and password you save for Workday and iCIMS accounts are kept with the rest of your data: synced to your account, encrypted like everything else, if you turn sync on, and never put in a backup file (which is plain text). SmartSubmit gives them only to Workday and iCIMS pages, over HTTPS, when you press Autofill on a sign-in or create-account page, and the panel never shows the password.
- **Your LinkedIn connections.** You connect LinkedIn by importing the copy of your connections that LinkedIn gives you. It stays on this browser: it is other people's information, so it is never synced or put in a backup. SmartSubmit compares it with the companies in your tracker and your job lists on your computer, and the panel on an application page shows only how many people you know there, never their names. The referrals you save (the people you asked, and where it stands) sync like the rest of your data, encrypted.
- **Who referred you.** When an application asks who referred you, SmartSubmit enters the name and email of the person you marked as agreeing to refer you at that company (or as having done it), into that page, when you press Autofill. Nobody else's details are entered.
- **LinkedIn.** SmartSubmit never visits LinkedIn for you. The searches it suggests are links you open yourself.
- **Job lists on GitHub, if you follow any.** SmartSubmit downloads each list's file from GitHub (`raw.githubusercontent.com`) when it checks: every hour unless you choose otherwise, and when you press Check. The request carries nothing about you, beyond what any download does (your IP address). What it finds stays on this browser; which lists you follow syncs, encrypted, like the rest of your data. Notifications about new jobs, if you turn them on, are shown by your browser and go nowhere else.
- **Reminders, if you turn them on.** SmartSubmit works out on your computer which applications have had no reply for a while and which steps are coming up, from the dates in your tracker, and your browser shows the reminders as notifications. Nothing is sent anywhere, and which reminders were shown is kept on that browser only.
- **Claude, by copy and paste.** SmartSubmit never signs in to or contacts claude.ai. It can copy a prepared prompt for you to paste into claude.ai or Claude in Chrome yourself; what you paste there is between you and Anthropic.
- **The links in sync emails** can open a page on SmartSubmit's GitHub Pages site, which says whether your email was confirmed. The page is static: it reads the result from its own address, in your browser, removes any sign-in details from the address bar, and sends nothing anywhere. Those details sit after a `#` in the address, a part browsers never send to the site.

## What it never does

SmartSubmit doesn't sell or share your data, show ads, track the sites you visit, or send anything to its developers. It doesn't run on sites other than the supported application systems unless you click its toolbar button on a page, and it doesn't read your email unless you ask it to read one.

## Permissions

- **Storage, unlimited storage:** to keep your data, including resume files, on your computer.
- **Access to the supported application systems** (Greenhouse, Lever, Ashby, Workday, iCIMS, SmartRecruiters, Workable): to show the panel and fill their forms.
- **Active tab, scripting:** to fill a form on any other site, or to read the email open on a mail site, only when you click the toolbar button there (and, for an email, choose **Update from this email**).
- **localhost:** to reach a model running on your own computer.
- **Alarms:** to sync every 15 minutes, if sync is on, to check the job lists you follow, and to look for reminders every 30 minutes, if they're on.
- **Optional notifications:** requested only if you turn on notifications for new jobs on your lists, or reminders about your applications; turning them off in SmartSubmit stops them.
- **Clipboard (write):** to copy a prompt for Claude when you ask.
- **Optional access to other sites:** requested only if you choose an online AI model, or a server on another machine, and only for that service's address.

## Changes to this policy

A new version of this policy is published here with a new date. Every change to it is in the project's public history on GitHub.

## Contact

Questions or concerns: open an issue at https://github.com/YousifElia/SmartSubmit/issues.
