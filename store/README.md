# Publishing SmartSubmit

Everything for listing SmartSubmit on the Chrome Web Store and Firefox Add-ons:

- [chrome-web-store.md](chrome-web-store.md): what to enter on each tab of the Chrome Web Store dashboard, including the privacy answers and a justification for each permission.
- [firefox-addons.md](firefox-addons.md): the same for Firefox Add-ons, with the notes for its reviewers.
- [description.txt](description.txt): the listing description, for both stores.
- [images/](images): seven screenshots at 1280×800, the two promo tiles and the store icon.

The packages aren't kept here: you build them.

## 1. Build the packages

```bash
npm run zip:store
```

This writes four files to `.output/store/`:

| File | Where it goes |
| --- | --- |
| `smartsubmit-<version>-chrome-web-store.zip` | Chrome Web Store |
| `smartsubmit-<version>-firefox-addons.zip` | Firefox Add-ons |
| `smartsubmit-<version>-firefox-sources.zip` | Firefox Add-ons, as the source code |
| `privacy-policy.txt` | Firefox Add-ons, pasted as the privacy policy |

How the store versions differ from the zips on GitHub:

- **No manifest key on Chrome.** The store refuses a new item that has one, and gives SmartSubmit its own extension ID.
- **No built-in sync server.** Store users who want sync create their own free Supabase project and enter its address and key on the Sync page, as the README's [Sync server](../README.md#sync-server) section explains. So SmartSubmit's developer receives nobody's data, not even an email address, and the privacy policy says so.
- **Built the way Firefox's reviewers build it,** from the source package alone, in a fresh folder, so the package they rebuild matches the one you upload exactly.

## 2. Accounts

**Chrome Web Store.** Register at the [developer dashboard](https://chrome.google.com/webstore/devconsole) with a Google account. Registration has a one-time fee (US$5 when last checked), and the account needs 2-Step Verification. Two things to decide before you start:

- The contact email you verify is shown on the listing, so you may prefer an address you keep for this.
- The dashboard asks whether you're a trader under EU law (the Digital Services Act). A trader's name, address and phone number are shown to people in the EU. Someone publishing a free personal project is usually a non-trader. It's your call, and the dashboard explains both options.

**Firefox Add-ons.** Sign in at the [Developer Hub](https://addons.mozilla.org/developers/) with a Mozilla account. It's free. Accept the developer agreement, and turn on two-step authentication if it asks.

## 3. Submit

Follow [chrome-web-store.md](chrome-web-store.md) and [firefox-addons.md](firefox-addons.md). Each takes 15 to 30 minutes, then the stores review the extension: usually a few days, and sometimes longer for a first submission.

## Things to know

- **On Chrome, the store version has a new ID,** so it doesn't see the data of a copy installed from GitHub. To move your data, either sign in to sync on both, with your own Supabase project, or use **Export backup** in Settings on the old copy and **Import backup** on the new one. A backup leaves out settings, job-site passwords and LinkedIn connections: set those up again. On Firefox, the ID stays the same.
- **Turn on GitHub Pages** (Settings → Pages → Source: GitHub Actions, then run the Pages workflow again). The page that sync's emails link to after confirming an address is served from there. Without it, that page doesn't load, though the address is confirmed all the same.
- **For each update,** raise the version in `package.json`, run `npm run zip:store`, and upload the new package. For Firefox, upload the new source package with it. Both stores refuse a version number that isn't higher than the last one.
- **To make the pictures again** after the interface changes:

  ```bash
  npx wxt build --mode e2e
  ```

  ```bash
  STORE_SHOTS=1 SS_SKIP_BUILD=1 npx playwright test tests/e2e/store-shots.spec.ts --trace off
  ```

  They use made-up people and companies, and replace the files in [images/](images).

## Option: a shared sync server

`npm run zip:store -- --sync-server` builds in the sync server from your `.env.production.local`. Store users could then sync without making a Supabase project. Before choosing it:

- Every store user's account would live in your project. Their data stays encrypted and unreadable to you, but you'd hold their email addresses. The privacy policy and both stores' privacy answers would have to say so.
- Supabase's built-in email sender only delivers to members of your Supabase organization, two emails an hour. Strangers' sign-up emails need a mail service of your own (custom SMTP) in the project.
- The free plan has storage and traffic limits.
- Firefox's reviewers would need the same values to rebuild the package, in your notes to them.
