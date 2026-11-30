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
VITE_APP_URL=https://grid-utilities-console-snowy.vercel.app/
```

### Team invitation email setup

In Supabase Authentication, set the Site URL to `https://grid-utilities-console-snowy.vercel.app/` and add `https://grid-utilities-console-snowy.vercel.app/?auth=confirm` to the redirect allow list. When deploying under a different public HTTPS URL, set `VITE_APP_URL` and register the corresponding URLs in Supabase. The application uses the public URL even when a supervisor sends an invitation from a local build.

Enable **Confirm email** for email signups and use the **Confirm signup** template with the Supabase `{{ .ConfirmationURL }}` link. Configure a production SMTP sender so recipients outside the Supabase project team can receive confirmation emails. Send a fresh confirmation email for anyone who received a link pointing at localhost. Supabase documents the required [URL configuration](https://supabase.com/docs/guides/auth/redirect-urls) and [SMTP setup](https://supabase.com/docs/guides/auth/auth-smtp).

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
