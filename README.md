# ⚡ Power Grid Utilities Console

An enterprise web application for utility contractors to manage **Coupa Invoices**, **Fulcrum Work Orders**, and **Connecteam Labor Timesheets**, providing real-time gross margin tracking, role classification, and crew performance analytics.

---

## 📖 Documentation

* **[Calculations & Data Guide (`GUIDE_ME.md`)](./GUIDE_ME.md)**: Plain-English guide explaining every metric, dollar amount, labor calculation, and chart formula without technical jargon.
* **[Developer Guide (`DEVELOPER_GUIDE.md`)](./DEVELOPER_GUIDE.md)**: Detailed file-by-file mapping, system architecture, Redux data flow, and role classification logic.
* **[Database Schema (`supabase_schema.sql`)](./supabase_schema.sql)**: PostgreSQL schema definitions, table constraints, and indexes for Supabase.

---

## 🚀 Quick Start

### 1. Prerequisites
* Node.js (v18+)
* Supabase Account & Project

### 2. Environment Setup
Create a `.env` file in the project root:
```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

### Team invitation email setup

In Supabase Authentication, set the Site URL to `https://grid-utilities-console-snowy.vercel.app/` and add `https://grid-utilities-console-snowy.vercel.app/?auth=confirm` to the redirect allow list. For another deployment, set the Edge Function's `APP_URL` secret to the public HTTPS URL and register the matching callback. New invitations use the server's URL even if the supervisor uses a local build.

Enable **Confirm email** for email signups and use the **Confirm signup** template with the Supabase `{{ .ConfirmationURL }}` link. Configure a production SMTP sender so recipients outside the Supabase project team can receive confirmation emails. Send a fresh confirmation email for anyone who received a link pointing at localhost. Supabase documents the required [URL configuration](https://supabase.com/docs/guides/auth/redirect-urls) and [SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp).

### Deploy Team Directory

Deploy the server function to the same Supabase project the frontend uses before releasing the updated frontend.

```sh
supabase functions deploy team-directory --project-ref YOUR_PROJECT_REF
```

The function checks the caller's confirmed Auth account and uses only the server-controlled `app_metadata.role` for directory management. In the SQL Editor, assign this role to each existing trusted supervisor or admin using the verified Auth user ID from Authentication → Users. Use `'Admin'` for admins.

```sql
UPDATE auth.users
SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || '{"role":"Supervisor"}'::jsonb
WHERE id = 'REPLACE_WITH_VERIFIED_USER_UUID'::uuid;
```

The directory lists email accounts from this project's Supabase Auth. Older removals that only deleted a profile will reappear in the directory until their Auth accounts are deleted. Deleting an Auth account releases its email for a new invitation. The invitation form shows a server-generated password in the read-only Assign Password field after you enter a valid email. The same credential is shown after the invitation succeeds.

### 3. Installation & Run
```bash
# Install dependencies
npm install

# Start development server
npm run dev

# Build for production
npm run build
```

### 4. Database Setup

For a new Supabase database, run [the base schema](./supabase_schema.sql) first. Before deploying the updated console to any environment, apply [the dataset actions migration](./migrations/2026-11-25_dataset_actions.sql). Back up existing labor entries before running it. The migration keeps the latest row for each matching set of shift details and pay inputs, then enforces uniqueness for later imports.

After the dataset actions migration, apply [the clear data fix](./migrations/2026-11-25_fix_clear_uploaded_datasets.sql). It updates the clear function for databases that require a WHERE clause on every DELETE.

---

## 🛠️ Tech Stack
* **Frontend**: React 18, TypeScript, Vite
* **State Management**: Redux Toolkit (`@reduxjs/toolkit`, `react-redux`)
* **Styling**: Tailwind CSS, Lucide Icons, Framer Motion
* **Database**: Supabase (PostgreSQL)
* **Data Processing**: SheetJS (`xlsx`)
