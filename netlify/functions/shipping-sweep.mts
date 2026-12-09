// netlify/functions/shipping-sweep.mts
//
// Scheduled hourly. Finds parcels the carrier has gone quiet on -- a stall
// sends no webhook, so shipping-event can never see one -- and emails the team
// once per stall. Logic: _shared/shipping-sweep.mjs; thresholds and the
// classifier: _shared/shipping-status.mjs.
//
// Wiring, all reused from shipping-event-background:
//   Sanity   shipping-deps.mts `sanity` (project/dataset from site-config,
//            SANITY_WRITE_TOKEN via sanityWriteToken). No variables of its own.
//   Alert    shipping-emails.mjs sendEmail + stallAlertEmail: same Resend
//            sender, branded wrapper and TEAM_EMAIL as the parcel alert. A
//            failed send throws, so the parcel is not stamped and the next run
//            tries again.
//   Stamp    server-patch.mjs serverPatch, so an open Studio draft gets the
//            stamp too and publishing it cannot roll the stamp back.
//
// Does nothing unless SHIPPING_ENABLED is "true", like the rest of Sendcloud.
// No config.path: scheduled functions have no public URL. To try it locally:
//   netlify dev
//   netlify functions:invoke shipping-sweep

import { runShippingSweep, stallStampPath } from './_shared/shipping-sweep.mjs';
import { sendEmail, stallAlertEmail } from './_shared/shipping-emails.mjs';
import { serverPatch } from './_shared/server-patch.mjs';
import { shippingEnabled } from './_shared/shipping-client.mjs';
import { sanity, getResend } from './_shared/shipping-deps.mts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export default async function handler(): Promise<Response> {
  if (!shippingEnabled()) return json({ skipped: 'SHIPPING_ENABLED is off' });
  if (!sanity.config().token) {
    console.error('shipping-sweep: missing Sanity write token, nothing swept');
    return json({ error: 'misconfigured' }, 500);
  }

  const sendTeamAlert = async ({ subject, lines, order }: any) => {
    const who = { id: order._id, type: order._type, test: order.test === true };
    const sent = await sendEmail(getResend(), stallAlertEmail(who, { subject, lines }));
    if (!sent.ok) throw new Error(sent.error);
  };
  const stamp = (orderId: string, parcelRef: string, iso: string) =>
    serverPatch(sanity, orderId, { set: { [stallStampPath(parcelRef)]: iso } });

  const r: any = await runShippingSweep({ sanity, sendTeamAlert, stamp });
  return r.ok ? json(r.tally) : json({ error: r.error }, 500);
}

// Hourly: the thresholds are measured in days.
export const config = { schedule: '@hourly' };
