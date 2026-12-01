# ps&sb - Application + Data layer

Express processing unit and Supabase (PostgreSQL, Auth, Realtime) for Lyn & Co Salon and Spa.

## Verification gate

Run `npm run check` from the repository root before using the combined
development command or producing a production build. It stops at the first
failure and runs API unit tests plus frontend and API production builds
(including their typechecks).
The same gate runs on pushes and pull requests in GitHub Actions. Configure the
`Verify / verify` status check as required in branch protection to prevent
merging while verification fails.

The unit tests currently cover promotion pricing, queue priority/service-lane
rules, wait and service-duration accuracy, Manila-time hourly demand, and the
admin report response shape with refund/void-adjusted totals.
`npm run lint` remains a separate command and currently reports existing
frontend lint errors.

These checks do not replace requirement-based acceptance testing or measure
runtime non-functional targets such as performance, availability, or
accessibility. Add measurable FR/NFR criteria and matching tests as those
requirements are defined.

## Express API (`api/`)

| Route | Purpose |
|-------|---------|
| `GET /api/catalog/services` | Visible services |
| `GET /api/catalog/packages` | Active service packages |
| `GET /api/catalog/promotions` | Active promotions |
| `GET /api/catalog/staff` | Active service staff |
| `GET /api/catalog/theme` | Public salon theme and customer queue URL |
| `POST /api/queue/join` | QR / kiosk join with priority rules |
| `POST /api/queue/get-wait-quote` | Availability-aware estimate for the selected service |
| `GET /api/queue/:entryId/live` | Public active-ticket summary without customer details |
| `GET /api/queue/:entryId` | Ticket and estimated wait |
| `POST /api/queue/:entryId/cancel` | Customer cancellation |
| `GET /api/queue/history/transactions` | Queue/service transaction history |
| `POST /api/queue/service/:itemId/start` | Start a queued service |
| `POST /api/queue/service/:itemId/call` | Call a customer for service |
| `PATCH /api/queue/service/:itemId/progress` | Update service progress |
| `POST /api/queue/service/:itemId/complete` | Complete a service |
| `GET /api/forecast` | Hybrid moving-average and linear-regression forecast |
| `GET /api/forecast/analytics` | Authenticated admin snapshot and peak-hour forecast |
| `GET /api/forecast/dataset/status` | Admin training-history count and saved MLR model |
| `POST /api/forecast/dataset/import` | Admin-only validated historical CSV row import |
| `POST /api/forecast/dataset/train` | Admin-only MLR training with chronological holdout evaluation |
| `GET /api/forecast/now-serving` | TV display payload |
| `GET /api/admin/workspace/audit-logs` | System audit events (administrator only) |
| `GET /api/admin/workspace/service-history` | Queue and service history (administrator only) |
| `GET/POST /api/admin/workspace/customers` | Customer records (administrator only) |
| `POST /api/admin/workspace/customers/:customerId/vip` | Update customer VIP status (administrator only) |
| `POST /api/admin/workspace/tags` | Create customer tag (administrator only) |
| `POST/DELETE /api/admin/workspace/customers/:customerId/tags/:tagId` | Assign or remove customer tag (administrator only) |
| `DELETE /api/admin/workspace/tags/:tagId` | Delete customer tag (administrator only) |
| `GET/POST/PATCH /api/admin/workspace/promotions` | Manage promotions and discounts (administrator only) |
| `GET/POST/PATCH /api/admin/workspace/packages` | Manage service packages (administrator only) |
| `GET /api/admin/workspace/checkout-candidates` | Completed unpaid visits (administrator only) |
| `GET/POST /api/admin/workspace/transactions` | POS transaction records and completed-ticket payments (administrator only) |
| `GET /api/admin/workspace/reports` | Date-filtered business reports (administrator only) |
| `GET /api/admin/workspace/backup` | Download full operational-data backup (administrator only) |
| `GET /api/admin/workspace/backup/files` | List scheduled backup snapshots on the configured drive (administrator only) |
| `GET /api/admin/workspace/backup/files/:fileName` | Download a scheduled snapshot from the configured drive (administrator only) |
| `GET /api/admin/workspace/backup/history` | Backup history (administrator only) |
| `GET /api/admin/workspace/backup/schedule-status` | Scheduled backup status (administrator only) |
| `POST /api/admin/workspace/backup/restore` | Restore full operational-data backup (administrator only) |
| `GET/PUT /api/admin/workspace/settings` | Salon details, hours, queue URL, and theme (administrator only) |
| `PATCH /api/admin/workspace/queue/:entryId/status` | Cancel or mark a waiting visit as a no-show (administrator only) |
| `PATCH /api/admin/workspace/queue/:entryId/assignment` | Assign a waiting visit to staff (administrator only) |
| `PATCH /api/admin/workspace/queue/:entryId/position` | Reorder the waiting queue atomically (administrator only) |

Workspace transaction records are the point-of-sale ledger and are separate
from the removed transaction-log feature. The current API does not include the
previously documented `pos-packages`, `pos-promotions`, or `package-sales`
routes. Workspace APIs are administrator-only unless stated otherwise above.
At checkout the API automatically applies the single highest-value eligible
active promotion; promotions do not stack, and a customer's prior one-per-
customer redemption makes that offer ineligible.

### Queue and seating assignments

When a customer joins, the API independently assigns a lounge seat for waiting
and reserves an available customer service seat for the selected service when
possible. Customer service seat labels appear on the customer's queue status
page. Staff stations remain separate and identify staff queue/work areas.
Services on one visit run sequentially: staff must complete the active service
before another service for that customer can start. Starting a service releases
the lounge seat; a completed visit is closed after its final service. Customer
and administrator cancellations, no-shows, and queue reordering are guarded by
database functions so seat reservations and service-item states stay in sync.
Walk-ins reserve seats for their estimated service window; appointments reserve
their scheduled window. Exclusion constraints prevent overlapping reservations.

### Database setup and migrations

The migrations in this repository are a partial continuation of the database
schema, not a complete bootstrap for a new Supabase project. Provision the
existing LynQ base schema (including its tables, enums, functions, and
constraints) before applying these migrations. The original baseline schema is
not present in this repository, so these files are not sufficient to initialize
an empty database.

Available migrations, in timestamp order:

1. `supabase/migrations/20261016090000_queue_seat_and_service_completion.sql`
2. `supabase/migrations/20261017100000_grant_authenticated_start_service.sql`
3. `supabase/migrations/20261017110000_queue_service_start_milestone.sql`
4. `supabase/migrations/20261017120000_allow_parallel_queue_services.sql`
5. `supabase/migrations/20261018160000_promotions_and_service_packages.sql`
6. `supabase/migrations/20261018170000_restore_authenticated_package_catalog_reads.sql`
7. `supabase/migrations/20261021150000_add_salon_system_settings.sql`
8. `supabase/migrations/20261022100000_add_customer_accounts.sql`
9. `supabase/migrations/20261022110000_add_transaction_logs.sql`
10. `supabase/migrations/20261022120000_remove_transaction_logs.sql`
11. `supabase/migrations/20261023120000_promotion_and_package_images.sql`
12. `supabase/migrations/20261023130000_queue_promotion_selection.sql`
13. `supabase/migrations/20261023140000_promotion_redemption_rules.sql`
14. `supabase/migrations/20261025160000_queue_privacy_consent.sql`
15. `supabase/migrations/20261025170000_queue_lifecycle_guards.sql`
16. `supabase/migrations/20261027120000_add_audit_logs_and_report_indexes.sql`
17. `supabase/migrations/20261027123000_add_station_out_of_service.sql`
18. `supabase/migrations/20261027124500_add_forecast_events.sql`
19. `supabase/migrations/20261027130000_add_pos_adjustments.sql`
20. `supabase/migrations/20261027150000_add_queue_parties.sql`
21. `supabase/migrations/20261028213000_add_queue_service_staff_preferences.sql`
22. `supabase/migrations/20261028230000_repair_forecast_schema.sql`
23. `supabase/migrations/20261101090000_queue_availability_and_sms_outbox.sql`
24. `supabase/migrations/20261101100000_assign_service_seat_on_start.sql`
25. `supabase/migrations/20261101110000_allow_authenticated_service_start.sql`
26. `supabase/migrations/20261102090000_customer_account_privacy_consent.sql`
27. `supabase/migrations/20261102100000_queue_admin_staff_workflows.sql`
28. `supabase/migrations/20261102110000_add_forecast_training_datasets.sql`
29. `supabase/migrations/20261102121000_shared_rate_limit_buckets.sql`
30. `supabase/migrations/20261104030000_add_service_completed_sms_milestone.sql`
31. `supabase/migrations/20261104040000_reserve_service_seat_on_call.sql`
32. `supabase/migrations/20261104050000_queue_seat_lookup_indexes.sql`
33. `supabase/migrations/20261104100000_repair_forecast_hourly_demand.sql`
34. `supabase/migrations/20261107100000_party_queue_support.sql`
35. `supabase/migrations/20261108110000_queue_reference_photos.sql`
36. `supabase/migrations/20261108120000_enable_queue_realtime.sql`
37. `supabase/migrations/20261108130000_manual_service_seat_status.sql`
38. `supabase/migrations/20261110090000_grant_authenticated_service_seat_start.sql`
39. `supabase/migrations/20261110130000_configure_hair_seats_5_to_7.sql`
40. `supabase/migrations/20261110140000_staff_station_coverage_grants.sql`
41. `supabase/migrations/20261111100000_profile_avatars.sql`
42. `supabase/migrations/20261111150000_reset_operational_history.sql`
43. `supabase/migrations/20261112023000_clear_customer_tags_on_reset.sql`
44. `supabase/migrations/20261112110000_fix_customer_reset_account_role_enum.sql`
45. `supabase/migrations/20261112120000_clear_service_durations_and_drop_waiting_seats.sql`
46. `supabase/migrations/20261116134000_customer_marketing_sms.sql`
47. `supabase/migrations/20261123100000_add_staff_contact_phone.sql`
48. `supabase/migrations/20261124120000_forecast_reset_and_queue_sms_outbox.sql`
49. `supabase/migrations/20261129100000_customer_identity_review.sql`

The operational-reset migrations are destructive deployment tooling. Back up
the target database first and review the exact reset function before running
`SELECT public.reset_lynq_operational_history();`. The latest reset clears
queue, service, payment, forecast/model, customer, promotion, and staff
operational data, and clears catalog service durations. It preserves admin
accounts, service names/prices, configured `customer_service_seats`, and
service packages. The latest migration also drops `public.waiting_seats` with
no `CASCADE`; it will stop if that table has dependent objects. Deploy the API
and frontend updates with the migration so services with unset durations are
handled safely.

The latest queue migrations must be applied before deploying their matching
API changes. They add shared API rate-limit storage, the service-completion SMS
milestone, transactional service-seat reservation when staff call a customer,
indexes for active seat reservations and near-turn queue lookups, linked party
check-in, private queue reference photos, queue/seat Realtime publication, and
manual service-seat statuses. Party joins require
`20261107100000_party_queue_support.sql` to be reviewed and applied to the
existing database.

Queue submissions are limited to five attempts per hour per signed-in account
or guest phone number, plus 120 attempts per IP address per 15-minute window.
These limits deter repeated submissions but do not merge customer identities.
They use the shared rate-limit function from
`20261123090000_add_api_rate_limits.sql`; ensure that migration is applied
before deploying the queue API changes.

Apply `20261129100000_customer_identity_review.sql` before deploying the
customer identity review flow. For non-kiosk bookings, a random first-party
browser token is hashed and compared with the submitted name and phone number
to suggest possible matches. Administrators confirm or dismiss suggestions;
confirmation links future bookings only and does not change past visits.

Apply the November 8 queue-photo, Realtime, and seat-status migrations to the
existing Supabase project before deploying their matching API and web changes.
The Realtime migration publishes queue entries, queue services, staff
availability, and customer service seats so staff/admin views can update across
devices. Manual seat status supports available, reserved, and unavailable;
manually reserved or unavailable seats are excluded from new queue assignments.

#### Promotional SMS

Apply `20261116134000_customer_marketing_sms.sql` before deploying the matching
API and customer web changes. Promotional texts use the unchecked queue-form
consent. Signed-in customers can opt out from Profile → System settings through
`GET/PATCH /api/customer/account/marketing-preference`. The worker targets
opted-in customers whose latest completed queue entry was 14–21 days ago, sends
active promotions and service-bundle packages to that same audience,
deduplicates each campaign, and enforces a maximum of two messages per rolling
30 days with at least seven days between messages. Return reminders and an
eligible offer are combined when possible. This feature uses the existing outbound SMS gateway;
inbound `STOP` replies are not supported, so no reply-to-stop instruction is
included in messages.

#### Queue/admin staff workflow deployment

Before deploying the API and web app changes, confirm that
`20261101090000_queue_availability_and_sms_outbox.sql` has been applied, then
apply `20261102100000_queue_admin_staff_workflows.sql` to the existing Supabase
project (for a linked project, use the repository's normal `supabase db push`
deployment process). This migration adds the staff rebalance request table and
transactional availability/reassignment functions, and extends the queue SMS
outbox for position and staff reassignment notifications.

Deploy the API and web app after the migration completes. The API requires its
existing Supabase service-role key for administrator password resets and
queue/staff workflow RPCs. To deliver customer notifications rather than just
record them, configure the existing queue SMS gateway settings. Verify staff
break/reassignment, queue reorder, workload accept/decline, and password reset
in a staging project before production rollout.

#### Forecast dataset import and MLR training

The admin Analytics page includes a CSV import and MLR training panel. Apply
`20261102110000_add_forecast_training_datasets.sql` before using it. The API
validates and idempotently imports historical records into `service_history`,
then evaluates the estimated-wait-time MLR with an 80/20 chronological holdout
and stores the model and MAE/baseline metrics in `mlr_models`.

An active model is used for live queue wait estimates only when it beats its
chronological holdout mean-baseline MAE. Its prediction is blended with the
existing queue-workload estimate at 40% MLR / 60% workload; unavailable
live features are centered at their training means. With no suitable active
model, the existing estimate is unchanged. Review source data, permissions,
sample size, and holdout metrics before training or activating a model. Do not
upload customer-identifying information in the training CSV.
Download the CSV template from the Analytics page. Required headers are
`Date`, `Service_Category`, `Service`, `Staff_Name`, `Staff_Experience_Level`,
`Stylist_Request`, `Add_On_Service`, `Queue_Length`, `Arrival_Rate_Per_Hr`,
`Station_Prep_Min`, `Hour_of_Day`, `Holiday`, `Payday`, `Time_Arrived`,
`Service_Start`, `Service_End`, `Waiting_Time_Min`, and
`Service_Duration_Min`. `Seat_No`, `Customer_Group`, and `Customer_Type` are
optional. Dates use `YYYY-MM-DD`; times use 12-hour AM/PM or 24-hour notation
and are interpreted as Philippines time. Rows must be chronologically valid,
and training requires at least 30 usable rows after the moving-average warm-up.
The hourly arrival forecast fits a separate demand MLR from the prior 90 days
of queue arrivals in Philippines time. It is used only when its chronological
holdout MAE beats the training-mean baseline; otherwise the forecast falls back
to the trailing seven-day moving average. Monthly predictions sum the modeled
daily arrivals, falling back to the recent three-month average when the demand
model is not active. The demand MLR is separate from the manually trained
wait-time MLR. Wait quotes are saved when a customer joins and compared with
the observed time to first service in Analytics; older visits without saved
quotes do not count toward wait MAE.

The queue service staff-preferences migration lets customers request a
different eligible stylist for each selected service, including each member
of a party. Requests are stored per service; staff/admin still confirm the
available station and final assignment when service begins.

The service-start API forwards the signed-in staff member's Supabase token to
the start RPC so the database can verify the caller. Apply the latest queue
service-start migrations before deploying that API change.

The transaction-log migration pair is retained in migration history; the later
migration removes that feature's table. It does not remove POS transactions.
Apply the privacy-consent and queue-lifecycle migrations before deploying API
changes that write consent data or call the guarded queue operations.

The forecast API can calculate from its SQL RPC while the event calendar is
unavailable, but scheduled holiday/promotion adjustments and forecast-log
snapshots require `20261028230000_repair_forecast_schema.sql`. If the dashboard
shows that event adjustments are unavailable, apply this migration to the
existing Supabase database and restart the API.

### Production deployment and release checks

The root build command covers both the frontend and API. Linting checks the
frontend:

```bash
npm run build
npm run lint
```

Deploy `ql-cf/` as the frontend and `ps-sb/api/` as the API. Build each from
its package directory (or use the root build), then start the API with
`npm start`; the API start command runs the compiled `dist/index.js`, so build
it before starting. Use Node.js 20 or newer. Do not deploy the API with
development dependencies omitted until after its TypeScript build has run.

#### Render adviser demo

The repository root `render.yaml` defines `lynq-demo-api` and
`lynq-demo-web` Blueprint services. Both have auto-deploy disabled so a push
does not publish unreviewed changes automatically. In Render, create a new
Blueprint from the GitHub repository and enter these values when prompted:

- API `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`
- Web `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`

Enter secrets only in Render's environment settings, never in chat or source
control. The Blueprint uses `https://lynq-demo-api.onrender.com` for the
frontend API URL and `https://lynq-demo-web.onrender.com` for the API CORS
origin and customer queue URL. If Render assigns different service domains,
update `VITE_API_URL`, `VITE_PUBLIC_QUEUE_URL`, and `WEB_APP_URL` to the exact
HTTPS service origins, then redeploy the frontend and API as needed.

Deploy the API and frontend, then verify login, queue, staff/admin pages, and
the customer QR flow. This project's migration history is a partial
continuation; do not use Render as a reason to push migrations blindly. Verify
the existing Supabase migration history and database backup/restore plan before
applying any migration. The Render Blueprint does not run database migrations.

Configure these frontend build-time variables in the web host:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (public client key only; never use the service-role key)
- `VITE_API_URL` (absolute API origin when hosted separately; leave empty for
  same-origin `/api` routing)
- `VITE_PUBLIC_QUEUE_URL` (optional public queue URL)

Customer accounts use a Philippine mobile number and password for new logins.
Configure a supported SMS provider in Supabase Auth and enable phone
confirmations before launch; the app uses Supabase SMS OTP for number
verification and password recovery/change. Queue milestone SMS uses the
separate API `SMS_GATEWAY_URL` and `SMS_API_KEY` settings and does not provide
account verification codes. For iProgSMS, set `SMS_GATEWAY_URL` to
`https://www.iprogsms.com/api/v1/sms_messages`; the API sends a JSON body with
`api_token`, `phone_number`, and `message`. Supabase Auth SMS is configured
separately through the `send-auth-sms` Edge Function and Supabase Send SMS
Hook. Existing customer accounts can continue logging in with their email
while transitioning; staff/admin authentication is unchanged.

Configure these API runtime variables in the API host:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (secret; server-side only)
- `WEB_APP_URL` (the exact HTTPS frontend origin allowed by CORS)
- `SMS_GATEWAY_URL` and `SMS_API_KEY` (optional; required for queue SMS)
- `PORT` (if required by the host)
- `NODE_ENV=production`

Apply `supabase/migrations/20261124120000_forecast_reset_and_queue_sms_outbox.sql` to create the retryable queue SMS outbox and the admin-only forecasting-data reset function. The Render Blueprint does not run database migrations automatically.

Scheduled full operational backups run daily at 20:30 (8:30 PM) in
`Asia/Manila` by default. Unless `LYNQ_BACKUP_DIR` is set, files are saved in
`.lynq/backups` under the API process user's home directory; set the variable to
choose another local folder. The API must remain running at the scheduled time.
Daily, weekly, monthly, and yearly snapshots are created, keeping 7 daily, 4
weekly, 12 monthly, and 5 yearly files. Backup files and their containing
directory are created with restrictive permissions where supported. Backups
include operational customer, queue, staff-profile, service, transaction,
settings, reporting, and audit data; authentication credentials and
provider secrets are excluded. If the configured folder is unavailable, the
run is skipped and the Backup & Restore page reports the result. The page lists
available snapshots and lets an administrator save one to the browser's
download location. Scheduled completion and failure notifications appear in
the Backup & Restore page while it is open, with the latest result retained
there. Manual exports require the administrator's current password.

The API refuses to start in production without HTTPS URLs, an explicit web
origin, and the service-role key.

Before any database release, take a verified backup and inspect the target:

```bash
supabase migration list --linked
supabase db push --linked --dry-run
```

This repository contains only migrations after the original baseline. The
linked database has previously reported remote baseline versions that do not
exist in the local migration directory, and the dry run stopped with
`LegacyDbPushMissingLocalError`. If that happens, stop: recover/review the
original baseline migrations or have the database owner reconcile the schema
and migration history. Do not run `supabase migration repair` or push pending
migrations blindly; history repair does not apply the missing schema. Review
each proposed migration and confirm a rollback/restore plan before applying
anything. In particular, `20261022120000_remove_transaction_logs.sql` drops
the `transaction_logs` table.

After migrations are reconciled, verify transaction listing/checkout, queue
assignment, and forecast events with a staging administrator.

```bash
cd api
npm install
npm run dev
```

Authentication, username resolution, staff creation, profile updates, and
password changes are provided by the Express API at `/api/auth`. They are not
Supabase Edge Functions.

### Open the local app on a phone or tablet

For tablet kiosk testing, connect the tablet and development computer to the
same Wi-Fi, then run `npm run dev` from the repository root. Open
`http://<computer-LAN-IP>:5173/kiosk` on the tablet (for example,
`http://192.168.x.x:5173/kiosk`); `localhost` only refers to the device you're
currently using. The API startup output lists the computer's LAN address.
Vite serves the frontend on the LAN and proxies `/api` requests to the local
API. Development CORS allows the computer's current LAN addresses on the Vite
ports.

If the page still will not load, allow inbound TCP port `5173` through Windows
Defender Firewall for the computer's active Wi-Fi profile, preferably limited
to the local Wi-Fi subnet. This rule may need the **Public** profile if Windows
classifies the Wi-Fi as Public. Keep both the frontend and API terminals
running, and confirm both devices are on the same network; guest Wi-Fi or
client isolation can block device-to-device connections. The phone uses the
frontend's `/api` proxy, so port `4000` does not need to be opened to the Wi-Fi.
