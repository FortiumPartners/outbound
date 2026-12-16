# #51 — Pilot outbound: Apollo enrolment, Plays, deals on reply/meeting

## Context
CPO INIT-011 S3. Pilot: 59 companies (CPO reports/roles/growth-pm/2026-12-15-pilot-list.csv: 40 trigger, 19-20 control), ~80 contacts, first send 2027-01-05 from burke.autrey@myfortiumpartner.com (Apollo mailbox 6989e743bfe7e30015476178). Burke sends every email by hand in Apollo's task queue for 2 weeks. Outbound must: import the list, enrich contacts, enrol them, record sent/replied/meeting as Plays with tags, and create a HubSpot deal (source=Outbound) only on a reply or booked meeting. Measure: meetings per 100 contacts by arm, decision 2027-02-12.

## Settled constraints (CPO board 1370/1455/1502/1589, bet doc)
- Pilot rows: POST /signals, type `acquisition` (trigger) / `other` (control), source `pilot-2027-01`.
- Never lead5 source; review list hides pilot rows by default; POST /:id/push returns 400 for pilot rows.
- No deal at enrolment. Deal on reply or meeting: source=Outbound, source_details "Outbound pilot – trigger|control".
- Contacts match by email first (HubSpot findOrCreateContact by email; name only as fallback for non-pilot with no email).
- pe_firm maps to ownership tag and PE company in HubSpot without a contact.
- Nothing sends from code. Apollo key is scoped (no send/approve endpoints) — enforced at Apollo.

## Approach
1. **Schema via migrations (Burke 12-15: "do it right"), PR 1 on its own:** add `prisma/migrations/` with `0_init` (baseline of the current schema; prod's Outbound tables match it exactly per a read-only `migrate diff`) and `20261215000000_play_pilot_tracking` (Play gets nullable `signalId` FK, `contactEmail`, `externalId @unique`, `tags Json`). `npm start` runs `prisma migrate deploy`. Prod is baselined once with `prisma migrate resolve --applied 0_init` before the merge (Burke approves that exact command). `db:push` script removed: prod DB `outbound_webhook` also holds another service's live tables, which `db push --accept-data-loss` would drop.
2. **Import script** `backend/src/scripts/import-pilot.ts`: reads the CSV, POSTs each row as a signal (rawPayload: company, domain, pe_firm, close_date, arm, seat, industry, sourceUrl). Idempotent via `sourceId = arm:row`.
3. **Enrich + enrol** `backend/src/services/apollo-client.ts` + `pilot-enrol.ts`: people match by domain + titles (CIO/CTO, CEO, operating partner), create Apollo contact, add to the pilot sequence (`emailer_campaigns/add_contact_ids`, mailbox 6989e743…). Run by hand per batch after Burke approves the list; records the Apollo contact id on the signal.
4. **Poller** `backend/src/scripts/sync-apollo.ts` as a Render cron every 15 min (digest pattern): reads `emailer_messages/search` for the pilot sequence; upserts Plays by `externalId` (sent → replied); on first reply or meeting, creates the HubSpot deal once (reuses #54's idempotent push path with source=Outbound, contact matched by email).
5. **Guards:** list default `source != pilot-2027-01`; push 400 on pilot source; findOrCreateContact email-first.

## Defect classes
- RACE: Play upsert keyed on unique `externalId`; deal creation goes through #54's claim + recorded deal id, so two poller runs can't make two deals. Test: two concurrent syncs → one deal.
- LOGIC: control arm must never reference the trigger; arm tag comes from the CSV, test asserts tags per arm.
- MATCH: email-first contact match; test that a same-name different-email contact is not reused.
- SWALLOW: poller failures are logged with counts and exit non-zero, so the Render cron shows red.

## Verification
- Red-first tests per guard (push 400 on pilot, list excludes pilot, email-first match, one deal on reply, Play upsert idempotent).
- `npm --prefix backend test` exit 0; /code-review high; PR + loop.
- After deploy: import dry-run count = 59; enrol one test contact (Burke's own address) into the sequence, confirm task appears in Apollo and no email sends; poller run creates 0 deals until a reply.
