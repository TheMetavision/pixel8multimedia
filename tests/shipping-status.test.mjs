// The name-first classifier as wired into the webhook path and the stall sweep.

import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeSanity, fakeResend, quietLog } from './helpers/fake-sanity.mjs';
import { classifyEvent, classifyStatus, isCarrierScan } from '../netlify/functions/_shared/tracking-status.mjs';
import { parcelEventPatch, applyParcelEvent } from '../netlify/functions/_shared/shipping-events.mjs';
import { runShippingSweep, OPEN_STATES, OPEN_ORDERS, stallStampPath } from '../netlify/functions/_shared/shipping-sweep.mjs';
import { stallAlertEmail, parcelAlertEmail } from '../netlify/functions/_shared/shipping-emails.mjs';

const ORDER_ID = 'order.cs_test_sweep';
const REF = 'P8-TESTSWEEP';

/* -------------------------------------------------------- classifier wiring */

test('8 Dec regression: 62990 "At sorting centre" is in transit, no alert', () => {
  const v = classifyEvent({ statusCode: 62990, status: 'At sorting centre' });
  assert.equal(v.kind, 'in_transit');
  assert.equal(v.alert, false);
  // By id alone too (no name forwarded).
  assert.equal(classifyStatus(62990, ''), 'in_transit');
});

test('Sendcloud\'s own spellings: centre/center both fold', () => {
  assert.equal(classifyStatus(3, 'En route to sorting center'), 'in_transit');
  assert.equal(classifyStatus(3, 'En route to sorting centre'), 'in_transit');
});

test('the name wins over a guessed id: 62990 named "Refused by recipient" alerts, 62996 named "At sorting centre" does not', () => {
  assert.equal(classifyEvent({ statusCode: 62990, status: 'Refused by recipient' }).alert, true);
  assert.equal(classifyEvent({ statusCode: 62996, status: 'At sorting centre' }).alert, false);
});

test('names seen in Pixel8 production map as expected', () => {
  const cases = [
    [1001, 'Being announced', 'pre_transit', false],
    [1000, 'Ready to send', 'pre_transit', false],
    [91, 'Parcel en route', 'in_transit', false],
    [11, 'Delivered', 'delivered', false],
    [62996, 'Exception', 'exception', true],
    [62992, 'Returned to sender', 'returned_to_sender', true],
    [2000, 'Cancelled', 'pre_transit', true],
  ];
  for (const [id, name, kind, alert] of cases) {
    const v = classifyEvent({ statusCode: id, status: name });
    assert.equal(v.kind, kind, name);
    assert.equal(v.alert, alert, name);
  }
});

test('unrecognised status: no change, quiet, flagged for review -- unless the carrier itself reports a problem', () => {
  const quiet = classifyEvent({ statusCode: 77777, status: 'Something new' });
  assert.equal(quiet.kind, null);
  assert.equal(quiet.alert, false);
  assert.equal(quiet.review, true);
  const loud = classifyEvent({ statusCode: 77777, status: 'Something new', carrierStatus: 'Parcel damaged' });
  assert.equal(loud.kind, 'exception');
  assert.equal(loud.alert, true);
});

test('a delay is not a scan and changes nothing', () => {
  const v = classifyEvent({ statusCode: 4, status: 'Delivery delayed' });
  assert.equal(v.kind, null);
  assert.equal(v.alert, false);
  assert.ok(!isCarrierScan(v.kind));
});

const labelled = (over = {}) => ({
  _id: ORDER_ID, _type: 'order', _rev: 'r1', orderNumber: REF, status: 'dispatched', dispatchEmailSentAt: '2026-12-08T10:42:00.000Z',
  customerName: 'Test Buyer', customerEmail: 'buyer@example.com',
  shipmentResult: {
    state: 'in_transit', dispatchedAt: '2026-12-08T10:31:03.000Z', labelCreatedAt: '2026-12-06T20:33:23.511Z',
    parcels: [{ parcelRef: '1', labelId: 'L1', status: 'in_transit', carrier: 'hermes_c2c_gb', trackingNumber: 'H01' }],
    events: [],
  },
  ...over,
});

test('parcelEventPatch: 62990 keeps the order in transit and raises no alert', () => {
  const { effects, set } = parcelEventPatch(labelled(), { kind: 'parcel', orderRef: REF, parcelRef: '1', statusCode: 62990, status: 'At sorting centre', at: '2026-12-08T18:17:58.000Z' });
  assert.equal(effects.alert, false);
  assert.equal(set['shipmentResult.state'], undefined, 'state untouched (stays in_transit)');
  assert.equal(set['shipmentResult.parcels'][0].status, 'in_transit');
  assert.equal(set['shipmentResult.parcels'][0].statusText, 'At sorting centre');
});

test('parcelEventPatch: an unrecognised status before the first scan is not a scan (no dispatch email)', () => {
  const doc = labelled({ shipmentResult: { state: 'label_created', parcels: [{ parcelRef: '1', labelId: 'L1', status: 'pre_transit' }], events: [] } });
  const { effects, set } = parcelEventPatch(doc, { kind: 'parcel', orderRef: REF, parcelRef: '1', statusCode: 77777, status: 'Something new', at: 't' });
  assert.equal(effects.firstScan, false);
  assert.equal(effects.alert, false);
  assert.equal(set['shipmentResult.parcels'][0].status, 'pre_transit', 'parcel status unchanged');
  assert.equal(set['shipmentResult.events'][0].kind, 'unknown', 'the event still records what it was');
});

test('applyParcelEvent: a real problem emails the team with the classifier\'s subject and reason', async () => {
  const sanity = fakeSanity([labelled()], { fetch: async () => ORDER_ID });
  const resend = fakeResend();
  await applyParcelEvent(
    { kind: 'parcel', orderRef: REF, parcelRef: '1', statusCode: 8, status: 'Delivery attempt failed', at: '2026-12-09T09:00:00Z' },
    { sanity, getResend: () => resend, log: quietLog, postDelivery: async () => {} },
  );
  assert.equal(resend.sent.length, 1);
  assert.match(resend.sent[0].subject, /P8-TESTSWEEP: parcel 1 has a delivery problem/);
  assert.match(resend.sent[0].html, /Why/);
  assert.equal(sanity.store.get(ORDER_ID).shipmentResult.state, 'exception');
});

test('applyParcelEvent: 62990 sends nothing at all', async () => {
  const sanity = fakeSanity([labelled()], { fetch: async () => ORDER_ID });
  const resend = fakeResend();
  await applyParcelEvent(
    { kind: 'parcel', orderRef: REF, parcelRef: '1', statusCode: 62990, status: 'At sorting centre', at: '2026-12-08T18:17:58.000Z' },
    { sanity, getResend: () => resend, log: quietLog, postDelivery: async () => {} },
  );
  assert.equal(resend.sent.length, 0);
  assert.equal(sanity.store.get(ORDER_ID).shipmentResult.state, 'in_transit');
});

test('parcelAlertEmail without a verdict keeps its old wording (returns, older callers)', () => {
  const m = parcelAlertEmail({ ref: REF, id: ORDER_ID, type: 'order' }, { parcelRef: '1' }, { status: 'Returned to sender' }, 'returned_to_sender');
  assert.match(m.subject, /is being returned to sender/);
});

/* -------------------------------------------------------------------- sweep */

// P8-XLR5CIKB as it is in production: label 2 Dec, never scanned.
const xlr = (over = {}) => ({
  _id: 'order.cs_live_xlr', _type: 'order', orderNumber: 'P8-XLR5CIKB', customerName: 'A Buyer', customerEmail: 'a@example.com',
  state: 'label_created', labelCreatedAt: '2026-12-02T20:27:24.721Z', dispatchedAt: null,
  parcels: [{ parcelRef: '1', carrier: 'hermes_c2c_gb', trackingNumber: 'H01XTA0005441060', status: 'pre_transit', statusText: 'Being announced' }],
  events: [
    { at: '2026-12-02T20:27:23.363Z', parcelRef: '1', status: 'Being announced', statusCode: 1001 },
    { at: '2026-12-02T20:27:24.022Z', parcelRef: '1', status: 'Ready to send', statusCode: 1000 },
  ],
  ...over,
});

function sweepDeps(orders, { failSend = false } = {}) {
  const alerts = [];
  const stamps = [];
  return {
    alerts, stamps,
    deps: {
      sanity: { fetch: async (q, p) => { assert.equal(q, OPEN_ORDERS); assert.deepEqual(p.openStates, OPEN_STATES); return orders; } },
      sendTeamAlert: async (a) => { if (failSend) throw new Error('Resend down'); alerts.push(a); },
      stamp: async (id, ref, iso) => { stamps.push({ id, ref, iso }); },
      log: quietLog,
    },
  };
}

test('sweep: P8-XLR5CIKB is quiet at 47h and alerts once past 48h (4 Dec), then stays quiet', async () => {
  const early = sweepDeps([xlr()]);
  await runShippingSweep({ ...early.deps, now: new Date('2026-12-04T19:00:00Z') });
  assert.equal(early.alerts.length, 0);

  const s = sweepDeps([xlr()]);
  const r = await runShippingSweep({ ...s.deps, now: new Date('2026-12-04T21:00:00Z') });
  assert.equal(r.tally.alerted, 1);
  assert.equal(s.alerts[0].subject, 'P8-XLR5CIKB: parcel 1 has not moved');
  assert.match(s.alerts[0].lines[0], /no carrier scan/);
  assert.deepEqual(s.stamps, [{ id: 'order.cs_live_xlr', ref: '1', iso: '2026-12-04T21:00:00.000Z' }]);

  // Stamped, nothing new from the carrier: no second alert.
  const again = sweepDeps([xlr({ parcels: [{ ...xlr().parcels[0], stallAlertedAt: '2026-12-04T21:00:00.000Z' }] })]);
  await runShippingSweep({ ...again.deps, now: new Date('2026-12-08T09:00:00Z') });
  assert.equal(again.alerts.length, 0);
});

test('sweep: re-arms after the carrier speaks again, then goes quiet again', async () => {
  const o = xlr({
    parcels: [{ ...xlr().parcels[0], stallAlertedAt: '2026-12-04T21:00:00.000Z' }],
    events: [...xlr().events, { at: '2026-12-05T08:00:00Z', parcelRef: '1', status: 'Parcel en route', statusCode: 91 }],
  });
  const s = sweepDeps([o]);
  await runShippingSweep({ ...s.deps, now: new Date('2026-12-09T09:00:00Z') }); // 97h after the scan
  assert.equal(s.alerts.length, 1);
});

test('sweep: a failed alert is not stamped, so the next run tries again', async () => {
  const s = sweepDeps([xlr()], { failSend: true });
  const r = await runShippingSweep({ ...s.deps, now: new Date('2026-12-05T09:00:00Z') });
  assert.equal(r.tally.alerted, 0);
  assert.equal(s.stamps.length, 0);
});

test('sweep: in transit within 96h is fine; a parcel whose current status alerts is the webhook\'s job', async () => {
  const moving = xlr({ events: [{ at: '2026-12-08T18:17:58Z', parcelRef: '1', status: 'At sorting centre', statusCode: 62990 }] });
  const problem = xlr({ events: [{ at: '2026-12-01T08:00:00Z', parcelRef: '1', status: 'Delivery attempt failed', statusCode: 8 }] });
  const s = sweepDeps([moving, problem]);
  await runShippingSweep({ ...s.deps, now: new Date('2026-12-09T09:00:00Z') });
  assert.equal(s.alerts.length, 0);
});

test('sweep: commissions are swept too (PX- ref read as orderNumber in the query)', () => {
  assert.match(OPEN_ORDERS, /_type in \["order", "commission"\]/);
  assert.match(OPEN_ORDERS, /"orderNumber": coalesce\(orderNumber, orderRef\)/);
});

test('sweep: a failed query reports, never throws', async () => {
  const r = await runShippingSweep({ sanity: { fetch: async () => { throw new Error('boom'); } }, sendTeamAlert: async () => {}, stamp: async () => {}, log: quietLog });
  assert.equal(r.ok, false);
});

test('stall stamp path targets the parcel by parcelRef', () => {
  assert.equal(stallStampPath('1'), 'shipmentResult.parcels[parcelRef=="1"].stallAlertedAt');
});

test('stallAlertEmail: team address, branded wrapper, Studio link, the sweep\'s own lines', () => {
  const m = stallAlertEmail({ id: 'order.x', type: 'order' }, { subject: 'P8-XLR5CIKB: parcel 1 has not moved', lines: ['label created 48h ago <b>', 'Nothing has been sent to the customer about this.'] });
  assert.equal(m.to[0], 'contact@pixel8multimedia.co.uk');
  assert.match(m.subject, /⚠ P8-XLR5CIKB: parcel 1 has not moved/);
  assert.match(m.html, /&lt;b&gt;/, 'lines are escaped');
  assert.match(m.html, /intent\/edit\/id=order\.x;type=order/);
});
