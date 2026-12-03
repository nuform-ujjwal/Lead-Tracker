# Lead Tracker

Lead Tracker is a sales workspace for an Indian B2B team. The demo includes 40 fictional leads. It uses browser storage and opens as Anita Desai, Manager. The profile menu can switch to a Member or to Vikram Rao, Admin.

## Run the demo

Open the supplied `Lead-Tracker.html` in a modern browser. The file includes its scripts and styles. It saves changes in that browser. Use fictional records for testing.

To run or package the demo from source with Node.js 22.12 or newer:

```sh
npm ci
npm run dev
npm run check
npm run build:demo
node scripts/package-demo.mjs dist-demo Lead-Tracker.html
```

Under **Import / Export**, select **Use 500-row sample** to try auto-mapping, duplicate handling, validation, import and undo. It loads a real Excel workbook generated in the browser. With an untouched demo and the default duplicate action, 499 rows are created and one matching record is skipped.

## Connect a shared workspace later

The source includes an optional Supabase data service, PostgreSQL migrations, a private attachment bucket, and an account creation function. The portable demo leaves these services inactive. The migrations are intended for a dedicated workspace project.

1. Create a dedicated Supabase project, apply the SQL migrations, and create the initial Auth account with a password. Insert that account into `leaddesk.members` with the `Admin` role and its chosen team. Disable general user sign-ups.
2. Copy the fields from `.env.example` into the deployment environment and use the project URL and publishable key. Keep service credentials on the server. Deploy with `npm run build`; the Vercel configuration handles client-side routes.
3. Deploy `workspace-create-user` and `workspace-register` with `LEADDESK_APP_URL` set to the hosted origin. Admins set an initial password under **Team → Add user**. The teammate signs in with their work email and initial password. Share those credentials privately. Teammates with an existing self-signup invitation can still use **Create account**. Pending accounts have 48 hours and five attempts. In **Team → Organization code**, Admins can renew an individual account’s signup access or rotate the shared organization code. Teammates can change their password from the account menu. An admin can reset a forgotten password through Supabase.
4. Set the daily web notification time under Settings → Notifications. The default is 9:30 am India time. The digest appears when the workspace is open at or after that time. It uses no email service or delivery worker.
5. Run `supabase/tests/workspace.sql` against a disposable database. Verify real sign-in, account creation, private attachments, the daily web digest and two simultaneous sessions in staging before migrating contacts.

The demo can open call, email and WhatsApp clients through contact links. It records attachment names locally. PDF reports use the browser’s print-to-PDF dialog.

## Claude lead drafts

In Vercel, add the server-only `ANTHROPIC_API_KEY` to the Production environment and redeploy. For local development, add the same variable to `.env.local` and restart Vite. You can set `ANTHROPIC_MODEL` to override the default `claude-sonnet-4-6`.

In **Leads → Draft with Claude**, type, paste, or dictate conversation notes. **Generate draft** sends the notes to Claude and fills the editable lead form. Review the contact, summary, and next action before saving. Dictation needs a browser that supports speech recognition.
