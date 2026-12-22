# <img src="web/public/favicon.svg" width="30" alt=""> Annotation Workspace

Review text annotations as a team. Import JSON datasets, compare reviewers’ labels in calibration rounds, track progress, and export the reviewed data.

## Set up Supabase

Use Node.js 22.12 or later and npm. Run all commands from the repository root.

Create a new Supabase project. Replace `YOUR_PROJECT_REF` with its project reference, then apply the [migrations](supabase/migrations) and deploy the invitation function.

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
npx supabase functions deploy invite-member
```

In **Authentication → Users**, create the owner account and copy its UID. Replace `OWNER_UID` below and run this query once in the **SQL Editor**.

```sql
select private.bootstrap_project('OWNER_UID'::uuid, 'Annotation Workspace');
```

## Run locally

Copy [web/.env.example](web/.env.example) to `web/.env.local`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` to your project's URL and publishable key.

```sh
npm --prefix web ci
npm --prefix web run dev
```

Open the URL printed by Vite, sign in as the owner, and go to **Imports** to upload a JSON dataset.

## Tests

Run `npm --prefix web run check` to lint, run unit and database tests, build the app, and run end-to-end tests in Google Chrome.
