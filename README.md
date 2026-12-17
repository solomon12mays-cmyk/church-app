# Church Community Management System (PWA)

A bilingual (**English & አማርኛ / Amharic**) Progressive Web App for church communities, built with zero external npm dependencies on **Node.js 24+** (`node:sqlite`, `node:http`, `node:crypto`) and a responsive offline-capable PWA frontend.

## Implemented Use Cases (UC1–UC27)

- **Authentication (Visitor / Member / Admin)**
  - `UC1` Register Account, `UC2` Login, `UC3` Logout, `UC4` Reset Password (code request & confirmation), `UC5` Manage Profile & Password
- **Member Management (Admin)**
  - `UC6` View Members, `UC7` Manage Member Accounts (Create/Edit/Delete), `UC8` Assign Member Role & Ministry Title, `UC9` Suspend / Activate Member
- **Contribution Management (ETB)**
  - `UC10` View 12-Month Contribution Table (Member 12-month grid & Admin all-members matrix)
  - `UC11` Declare Monthly Payment (Telebirr, CBE Birr, Bank Transfer, Cash + receipt image/PDF upload)
  - `UC12` View Contribution History
  - `UC13` Verify Payment Declaration (`UC14` Approve Payment / `UC15` Reject Payment with reason)
  - `UC16` Manage Monthly Contribution Amount (ETB)
  - `UC17` Generate Contribution Report (JSON summary, printable view, CSV export)
- **Church Communication**
  - `UC18` Access Church Chat (General Fellowship, Prayer Requests, Choir & Hymns)
  - `UC19` Send Message & `UC20` View Messages (real-time Server-Sent Events + moderation)
- **Media Management**
  - `UC21` Upload Media (Audio, Video, Images, Documents), `UC22` View / Play Media, `UC23` Manage Media Content (Admin), `UC24` Upload Hymns and Lyrics (Admin)
- **Administration**
  - `UC25` View Admin Dashboard & `UC26` View System Statistics
  - `UC27` Manage Church Announcements (published to Visitor landing page & Member dashboard)

## Running the App

```powershell
node src/server.js
```

Open `http://localhost:3000` in your browser. You can install it as a PWA from the browser address bar or the **Install App** button.

### Seeded Demo Accounts
- **Administrator**: `admin@church.local` / `Admin@123`
- **Member**: `abebe@church.local` / `Member@123`

## Running Tests

```powershell
node --test test/app.test.js
```
