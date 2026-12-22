# TrainingVector LMS

TrainingVector LMS is a full stack business LMS application for training videos, course sequencing, progress tracking, role-based access, assignments, and reporting.

## About me
Hi, Antonio Guerrisi here and I’m the mind behind this project. I develop following the principles of Vibe Coding. For me, coding is as much about intuition and flow as it is about logic: it's about capturing an idea and turning it into reality while the energy is high.

Beyond this repository, I’m a creator constantly exploring new digital frontiers. You can see more of my work and philosophy over [my site](https://antonio.guerrisi.net).

If you find this project (or any of my work) interesting, please consider tapping the badge to <a href='https://ko-fi.com/J3J617WRZF' target='_blank'><img height='36' style='border:0px;height:24px;vertical-align:middle;' src='https://storage.ko-fi.com/cdn/kofi1.png?v=6' border='0' alt='Buy Me a Coffee at ko-fi.com' /></a>  
It’s a great way to fuel my next coding session and keep the vibes alive!

## Feedback and ideas
I built this because I needed it (or just thought it would be cool), but it’s a living thing. If you stumble upon a bug, have an idea that would make this 10x better, or just want to suggest a new feature, don’t be a stranger; open an Issue! I’m all ears (and usually looking for an excuse to open up the editor again).

## Stack

- Frontend: React, TypeScript, Vite, Tailwind CSS, shadcn-style UI primitives, lucide-react
- Backend: Node.js, Express, TypeScript, Prisma
- Database: PostgreSQL
- Cache: Redis
- Local deployment: Docker Compose with separate frontend, backend, database, and cache services

## Quick Start With Docker

```bash
docker compose up --build
```

Docker Compose enables `SEED_DEMO_DATA=true` for the backend service, so the demo users and sample course data are created automatically on startup.

The demo course includes two bundled 60-second GDPR videos in Italian, with synthetic narration, subtitles, checkpoints, and sequential unlocking. The backend serves the MP4 files from `apps/backend/demo` at `/demo/`; no external video host is required. Seeding replaces the original flower sample videos, but preserves videos already customized to use a different source.

Open:

- Frontend: http://localhost:5173
- Backend health check: http://localhost:4000/api/health

## Development

```bash
npm install
docker compose up -d database cache
npm run db:push
npm run seed
npm run dev
```

For local development, do not copy the production `.env.example`: the backend defaults to development mode with PostgreSQL at `localhost:5432`, Redis at `localhost:6379`, and the frontend/API at `localhost:5173`/`localhost:4000`. The `db:push` and `seed` scripts load the repository root `.env`, then the backend `.env`, without overriding existing environment variables, and default `DATABASE_URL` to `postgresql://lms:lms@localhost:5432/lms?schema=public` when absent.

For development on a headless host, open `http://samael:5173` from your PC. Vite accepts the `samael` hostname and proxies `/api`, `/uploads` and `/demo` to the backend on the server itself, using `PORT` (default `4000`). The browser only needs frontend port `5173`; leave `VITE_API_URL` unset to use this proxy. An explicit `VITE_API_URL` overrides it and must be reachable from the browser, not just from the server. Restart `npm run dev` after changing the configuration. This development proxy does not change the Docker/Nginx production configuration.

If a production `.env` already exists, its `database` and `cache` hostnames work only inside Docker. For commands running on the host, export `DATABASE_URL` with `localhost` and the published database port, and `REDIS_URL` with `localhost` and the published cache port. Keep the existing database credentials, not necessarily the demo defaults. Also override `NODE_ENV=development` and `CORS_ORIGIN` as appropriate before `npm run dev`. These host-run commands require PostgreSQL and Redis ports published at least on loopback; a Docker-only deployment without published internal services should instead run Prisma inside the backend container.

## Document learning content

Staff can upload MP4, PDF, PPT and PPTX files in the content library and assign them independently or add them to courses. PDF pages and presentation slides are converted to images at upload time; learners move through them in order and can use fullscreen mode. Opening the last page completes the item. Documents are limited to 500 pages; conversion may change presentation fonts or layout and does not preserve animations or media.

Docker installs LibreOffice and Poppler in the backend image. For local backend development, install `libreoffice`, `pdfinfo`, and `pdftoppm` on the host. Rebuild the backend and apply the Prisma schema (`npm run db:push` for local development; Compose runs it at startup) after updating.

The viewer disables text selection, copying and the context menu on pages, but this is a deterrent only: anyone able to view content can still capture or save it.

## Progress certification and transcripts

Completion and certification are separate. A completed video, PDF or presentation is eligible for manual review; it is not automatically certified. Professors and administrators can use **Certification** to select a learner and issue an internal completion attestation for a content item, either within a course or as a standalone assignment. This does not issue a course-level diploma or an accredited qualification.

The server checks the recorded completion plus all current H5P checkpoints, or every PDF page/presentation slide, before accepting an attestation. It stores a unique certificate ID, learner and content snapshots, evidence, issuer and issue date. Repeated requests do not create duplicate attestations or change the issuer. Attestations are historical records: later edits, progress changes or content deletion do not rewrite them. There is no revocation or reissue workflow in this initial version.

Select a learner in **Certification** to view and export their transcript as CSV. Students have **My transcript**, where they can only view/export their own activity and attestations. Transcripts contain recorded activity, not unstarted assignments; CSV includes the certification ID, date and issuer, and preserves attestations for deleted content.

Apply the updated Prisma schema before starting the updated backend (`npm run db:push` for a host-run backend; Docker applies it at startup). Run integration checks against an isolated temporary schema with:

```bash
npm run build
LMS_TEST_DATABASE_URL='postgresql://lms:lms@localhost:5432/lms?schema=public' \
  node --test apps/backend/scripts/certifications.integration.test.mjs
```

Use your test database credentials. The test creates and removes its own schema; it does not modify existing users or progress.

## Production configuration

Only for production deployment, copy the configuration template at the repository root:

```bash
cp .env.example .env
# Edit .env for your deployment before starting containers.
docker compose up -d --build
```

`.env` is ignored by Git and must never be committed. Docker Compose reads it automatically; `.env.example` documents all supported deployment variables. Without `.env`, Compose keeps the generic localhost demo defaults used by Quick Start.

Set a strong `POSTGRES_PASSWORD` and an independent random `JWT_SECRET`. Keep `DATABASE_URL` consistent with `POSTGRES_DB`, `POSTGRES_USER`, and `POSTGRES_PASSWORD` (URL-encode special characters). The `database` and `cache` hostnames are internal Docker service names; do not replace them with the public hostname. Changing these variables does not change credentials inside an already initialized PostgreSQL volume.

Set `CORS_ORIGIN` to the exact public frontend origin, and `VITE_API_URL` to the API URL reachable by users' browsers. Both examples default to `localhost`; use your deployment hostname for remote access. `VITE_API_URL` is embedded at build time: rebuild the frontend after changing it. Never put secrets in `VITE_*` variables, which are public.

`FRONTEND_PORT`, `BACKEND_PORT`, `DATABASE_PORT`, and `CACHE_PORT` control published host ports; `PORT` controls the backend's internal listening port. Update the public URLs if you change the published frontend/API ports. `UPLOAD_DIR` must be a relative directory beneath the backend working directory so the Compose volume remains mounted at the same location.

Keep `NODE_ENV=production` and `SEED_DEMO_DATA=false` for real production data. Enable demo seeding only on a demonstration instance: it creates known demo credentials and resets their passwords on each startup. The Compose example is a starting point, not production hardening: configure HTTPS and restrict or remove public database/cache port exposure.

### First administrator (without demo data)

After the backend has started and applied the database schema, create the initial administrator in an interactive terminal:

```bash
docker compose exec backend npm run admin:create
```

For a host-run backend, apply the schema with `npm run db:push`, then run `npm run admin:create` from the repository root. It uses the same database configuration as `db:push`.

The command asks for a name, email, password and password confirmation. Password input is hidden, must contain at least 12 characters and must not exceed 72 UTF-8 bytes. No credentials are passed in command arguments, and no demo courses or users are created. Sign in with the email and password you chose.

The command refuses to run when any administrator already exists, including an administrator created by the demo seed. It never resets passwords or promotes existing users. Use the existing administrator account to manage additional users. Keep `SEED_DEMO_DATA=false`.

Demo accounts created by the seed script:

- Admin: `admin@lms.local` / `admin123`
- Professor: `professor@lms.local` / `professor123`
- Student: `student@lms.local` / `student123`

## Versioning

The canonical application version is stored in `VERSION` with the format `major.minor.revision+build`.

Use these commands instead of editing version files manually:

```bash
npm run version:revision
npm run version:feature
npm run version:major
```

Install the automatic Git pre-commit version hook after initializing or cloning the repository:

```bash
npm run version:install-hook
```

## Implemented Features

- JWT login and `STUDENT`, `PROFESSOR`, `ADMIN` roles
- Course and video management with sequential content unlocking
- Standalone video assignments
- MP4 upload for administrators
- H5P-compatible popup and interaction configuration in the video player
- Video progress and completion tracking
- H5P/xAPI-style event recording
- Completion and progress reports
- Course or standalone video assignments to users or groups
- Docker Compose services split by responsibility
