# Appointments inside her own Google calendar

Approved 2026-12-27.

**Why:** she wants to see appointments in the calendar she already uses, without adding a second one.

**What:** every appointment (booked in management or online) is written into her calendar with the client's
name, treatment and phone. Moving it moves the event; cancelling removes it. The subscribed phone calendar
(`/calendar/<token>.ics`) is removed. She shares the calendar with the service account with
"Make changes to events" (to be set up later from a PC; until then appointments wait and are retried).

**Approaches:** write through the existing service account (chosen: nothing new to set up but one permission);
email invitations (she would accept each one); add a calendar scope to her Gmail sign-in (another consent).

**Rules**
- Events are marked transparent ("Free"), so they are not read back as busy; the site blocks its own times already.
- Sent right after the request that changed them, and by the 5-minute job for anything that failed.
- At most 10 per run (free plan subrequest limit). Appointments that ended over 30 days ago are left alone.
- A failure is shown in הגדרות and never affects booking.
