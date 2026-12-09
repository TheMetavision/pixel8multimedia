/**
 * The Sendcloud flow's emails: the team's notices (label ready, problems,
 * returns), and the two a customer gets about a return (the label, or a
 * polite no).
 *
 * The customer's "on the way" email is NOT here -- it is the branded dispatch
 * email in dispatch-email.mjs, sent once whichever path ships.
 *
 * Team emails go to TEAM_EMAIL (site-config). The point a return is collected
 * from is only ever named to the team.
 */
import { carrierName } from './parcel-bands.mjs';
import { setting } from './site-config.mjs';
import { esc } from './dispatch-email.mjs';
import { emailLogoImg } from './email-logo.mjs';
import { alertSubject } from './shipping-status.mjs';

export { esc };


export const studioLink = (id, type) => `${setting('STUDIO_URL')}/intent/edit/id=${encodeURIComponent(id)};type=${type}`;

/** Label links go through /admin Basic Auth (admin-auth.ts). */
export const adminOrigin = () => process.env.URL || setting('SITE_URL');
export const labelLink = (labelId) => `${adminOrigin()}/admin/shipping/label/${encodeURIComponent(labelId)}`;

export const teamAddress = () => setting('TEAM_EMAIL');
const money = (n) => `£${(Number(n) || 0).toFixed(2)}`;
/* [TEST] while SHIPPING_TEST_MODE is on, and always for an order or
   commission paid in Stripe test mode (who.test, from doc.test), so a test
   order's team emails stay marked once production's test mode is off. */
const testTag = (test = false) => (test === true || ['true', '1', 'yes'].includes(String(process.env.SHIPPING_TEST_MODE || '').toLowerCase()) ? '[TEST] ' : '');

/** Resend reports a refusal by returning an error, so both shapes become { ok, error }. */
export async function sendEmail(resend, message) {
  if (!resend) return { ok: false, error: 'RESEND_API_KEY is not set' };
  try {
    const { error } = await resend.emails.send({ from: setting('EMAIL_FROM'), ...message });
    if (error) return { ok: false, error: `${error.name || 'Error'}: ${error.message || 'Resend rejected the send'}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/** Team emails: plain, with the logo at the top. */
const plainWrap = (inner) => `<div style="font-family: Arial, sans-serif; font-size: 14px; line-height: 1.6; color: #222; max-width: 680px;"><div style="margin:0 0 16px;">${emailLogoImg({ style: 'margin:0;' })}</div>${inner}</div>`;
const table = (rows) => `<table cellpadding="6" cellspacing="0" border="1" style="border-collapse: collapse; border-color: #ddd; font-size: 13px; margin: 12px 0;">${rows}</table>`;

/** Customer emails: the same card as the dispatch and commission emails. */
const card = (title, inner) => `
<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f4f4f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f7;padding:40px 20px;"><tr><td align="center">
    <table width="560" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.06);">
      <tr><td style="background:#0e0e14;padding:32px 40px 24px;text-align:center;">
        ${emailLogoImg()}
      </td></tr>
      <tr><td style="padding:40px;color:#374151;font-size:15px;line-height:1.6;">
        <h2 style="margin:0 0 12px;font-size:20px;color:#1a1a2e;">${title}</h2>
        ${inner}
      </td></tr>
      <tr><td style="background:#f9fafb;padding:24px 40px;border-top:1px solid #e5e7eb;">
        <p style="margin:0;color:#6b7280;font-size:12px;text-align:center;">Pixel8 Multimedia · hello@pixel8multimedia.co.uk<br>
        <a href="${setting('SITE_URL')}" style="color:#7c3aed;text-decoration:none;">pixel8multimedia.co.uk</a></p>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;

/* ------------------------------------------------------------------ team: outbound */

/** @param {{ ref: string, id: string, type: 'order'|'commission', name: string, address: object }} who */
export function labelReadyEmail(who, parcels) {
  const rows = `<tr style="background:#f3f3f3"><th>Parcel</th><th>Band</th><th>Carrier / option</th><th>Quoted</th><th>Tracking</th><th>Label</th></tr>`
    + parcels.map((p) => `<tr>
      <td>${esc(p.parcelRef)}</td><td>${esc(p.band)}</td>
      <td>${esc(carrierName(p.carrier))}<br><span style="color:#6b7280">${esc(p.option || '')}</span></td>
      <td>${p.quotedPrice != null ? money(p.quotedPrice) : '—'}</td>
      <td>${esc(p.trackingNumber || '—')}</td>
      <td><a href="${esc(labelLink(p.labelId))}"><strong>Print label</strong></a></td></tr>`).join('');
  return {
    to: [teamAddress()],
    subject: `${testTag(who.test)}🏷️ Label ready — ${who.ref} (${parcels.length} parcel${parcels.length === 1 ? '' : 's'})`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">Label${parcels.length === 1 ? '' : 's'} ready for ${esc(who.ref)}</h2>
      <p>${esc(who.name || '')} — ${esc([who.address?.city, who.address?.postcode].filter(Boolean).join(', '))}</p>
      ${table(rows)}
      <p>The customer has <strong>not</strong> been emailed. They get the dispatch email with tracking at the first carrier scan.</p>
      <p>The label links ask for the admin password. <a href="${esc(studioLink(who.id, who.type))}">Open it in the Studio</a>.</p>`),
  };
}

export function shipmentProblemEmail(who, reason) {
  return {
    to: [teamAddress()],
    subject: `${testTag(who.test)}⚠ Shipping problem — ${who.ref}`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">No label for ${esc(who.ref)}</h2>
      <p>The shipment is marked <strong>Exception</strong> and nothing more will happen until you change it.</p>
      <p style="background:#fff3f3;border-left:4px solid #c00;padding:10px 12px;white-space:pre-wrap">${esc(reason)}</p>
      <p>Fix the parcel plan (or the band set-up on the shipping service), then set Shipment to
      <strong>On hold</strong> and back to <strong>Ready to ship</strong> to try again. Parcels that already have a label are not bought twice.</p>
      <p><a href="${esc(studioLink(who.id, who.type))}">Open it in the Studio</a></p>`),
  };
}

export function parcelAlertEmail(who, parcel, event, kind, verdict) {
  const what = kind === 'returned_to_sender' ? 'is being returned to sender' : 'has a delivery problem';
  // The classifier's own wording when there is a verdict (shipping-status.mjs alertSubject).
  const headline = verdict
    ? alertSubject(who.ref, parcel?.parcelRef || event.parcelRef || '?', verdict)
    : `${who.ref}: parcel ${parcel?.parcelRef || '?'} ${what}`;
  return {
    to: [teamAddress()],
    subject: `${testTag(who.test)}⚠ ${headline}`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">${esc(headline)}</h2>
      ${table(`
        <tr><th align="left">Status</th><td>${esc(event.status || '')} (${esc(event.statusCode ?? '')})</td></tr>
        ${verdict?.reason ? `<tr><th align="left">Why</th><td>${esc(verdict.reason)}</td></tr>` : ''}
        <tr><th align="left">Carrier says</th><td>${esc(event.carrierStatus || '—')}</td></tr>
        <tr><th align="left">Tracking</th><td>${event.trackingUrl ? `<a href="${esc(event.trackingUrl)}">${esc(event.trackingNumber || 'link')}</a>` : esc(event.trackingNumber || '—')}</td></tr>
        <tr><th align="left">Customer</th><td>${esc(who.name || '')} &lt;${esc(who.email || '')}&gt;</td></tr>
        <tr><th align="left">At</th><td>${esc(event.at || '')}</td></tr>`)}
      <p>Nothing has been sent to the customer about this.</p>
      <p><a href="${esc(studioLink(who.id, who.type))}">Open it in the Studio</a></p>`),
  };
}

/**
 * shipping-sweep's stall alert: a parcel the carrier has gone quiet on. Same
 * address, branded wrapper and sender as the webhook's parcel alert. `lines`
 * are the sweep's own; `subject` likewise.
 */
export function stallAlertEmail(who, { subject, lines }) {
  return {
    to: [teamAddress()],
    subject: `${testTag(who.test)}⚠ ${subject}`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">${esc(subject)}</h2>
      ${(lines || []).map((l) => `<p style="margin:0 0 6px">${esc(l)}</p>`).join('')}
      <p><a href="${esc(studioLink(who.id, who.type))}">Open it in the Studio</a></p>`),
  };
}

/* ------------------------------------------------------------------ team: returns */

const returnLinesTable = (ret) => table(
  `<tr style="background:#f3f3f3"><th>Item</th><th>Format / size</th><th>Qty</th><th>Price</th></tr>`
  + (ret.lines || []).map((l) => `<tr><td>${esc(l.productTitle)}</td><td>${esc([l.format, l.size].filter(Boolean).join(' / '))}</td>
    <td>${esc(l.quantity)}</td><td>${money((l.unitPrice || 0) * (l.quantity || 1))}</td></tr>`).join(''));

export function newReturnEmail(ret) {
  return {
    to: [teamAddress()],
    subject: `${testTag()}↩️ Return request ${ret.returnNumber} — ${ret.customerName || ''}${ret.deliveryDateUnknown ? ' — ⚠ delivery date unknown' : ''}`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">Return request ${esc(ret.returnNumber)}</h2>
      <p>Order <strong>${esc(ret.orderNumber)}</strong> — ${esc(ret.customerName || '')} &lt;${esc(ret.customerEmail || '')}&gt;</p>
      ${returnLinesTable(ret)}
      <p><strong>Reason:</strong> ${esc(ret.reasonLabel || ret.reason || '')}</p>
      ${ret.customerNotes ? `<p><strong>Notes:</strong></p><p style="white-space:pre-wrap;background:#f7f7f7;padding:8px 10px">${esc(ret.customerNotes)}</p>` : ''}
      ${ret.quotedPostage != null ? `<p>The customer was shown <strong>${money(ret.quotedPostage)}</strong> return postage before submitting.</p>` : ''}
      ${ret.deliveryDateUnknown
        ? '<p style="background:#fff8e1;border-left:4px solid #f0a500;padding:10px 12px"><strong>Delivery date unknown.</strong> This order has no recorded delivery, so the 14-day window could not be checked. Judge it yourself before approving.</p>'
        : `<p>Delivered ${esc(ret.deliveredAt ? new Date(ret.deliveredAt).toLocaleDateString('en-GB', { timeZone: 'Europe/London' }) : '')}; the 14 days to change their mind run to ${esc(ret.windowEndsOn || '')}.</p>`}
      <p>Approve or reject it in the Studio. Approving buys the return label and emails it to the customer; the return postage is deducted from their refund (refunds stay manual in Stripe).</p>
      <p><a href="${esc(studioLink(ret._id, 'returnRequest'))}">Open the return in the Studio</a></p>`),
  };
}

export function returnProblemEmail(ret, reason) {
  return {
    to: [teamAddress()],
    subject: `${testTag()}⚠ Return ${ret.returnNumber || ret._id}: no label sent`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">No return label for ${esc(ret.returnNumber || ret._id)}</h2>
      <p style="background:#fff3f3;border-left:4px solid #c00;padding:10px 12px;white-space:pre-wrap">${esc(reason)}</p>
      <p>The customer has not been emailed. Fix it in the Studio (a band, usually), then set the status to Requested and back to Approved to try again.</p>
      <p><a href="${esc(studioLink(ret._id, 'returnRequest'))}">Open the return in the Studio</a></p>`),
  };
}

export function returnAlertEmail(ret, event, kind) {
  const what = kind === 'returned_to_sender' ? 'is going back to the customer' : 'has a carrier problem';
  return {
    to: [teamAddress()],
    subject: `${testTag()}⚠ Return ${ret.returnNumber || ret._id} ${what}`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">Return ${esc(ret.returnNumber || ret._id)} ${what}</h2>
      ${table(`
        <tr><th align="left">Status</th><td>${esc(event?.status || '')} (${esc(event?.statusCode ?? '')})</td></tr>
        <tr><th align="left">Carrier says</th><td>${esc(event?.carrierStatus || '—')}</td></tr>
        <tr><th align="left">Tracking</th><td>${event?.trackingUrl ? `<a href="${esc(event.trackingUrl)}">${esc(ret.trackingNumber || 'link')}</a>` : esc(ret.trackingNumber || '—')}</td></tr>
        <tr><th align="left">Customer</th><td>${esc(ret.customerName || '')} &lt;${esc(ret.customerEmail || '')}&gt;</td></tr>`)}
      <p>Nothing has been sent to the customer about this.</p>
      <p><a href="${esc(studioLink(ret._id, 'returnRequest'))}">Open the return in the Studio</a></p>`),
  };
}

/** Which point a return went to. Team email only -- never shown to a customer. */
export function collectionPoint(carrier) {
  const s = String(carrier || '').toLowerCase();
  if (s.startsWith('inpost')) return setting('RETURN_POINT_INPOST');
  if (s.startsWith('hermes') || s.startsWith('evri')) return setting('RETURN_POINT_EVRI');
  if (s.startsWith('ups')) return setting('RETURN_POINT_UPS');
  return `the ${carrierName(carrier)} return point set on the shipping service`;
}

export function returnReadyEmail(ret, event) {
  return {
    to: [teamAddress()],
    subject: `${testTag()}📬 Return ${ret.returnNumber} is ready to collect — ${carrierName(ret.carrier)}`,
    html: plainWrap(`
      <h2 style="margin:0 0 8px">Return ${esc(ret.returnNumber)} is waiting to be collected</h2>
      <p><strong>Collect from:</strong> ${esc(collectionPoint(ret.carrier))}</p>
      ${table(`
        <tr><th align="left">Carrier</th><td>${esc(carrierName(ret.carrier))}</td></tr>
        <tr><th align="left">Tracking</th><td>${event?.trackingUrl ? `<a href="${esc(event.trackingUrl)}">${esc(ret.trackingNumber || 'link')}</a>` : esc(ret.trackingNumber || '—')}</td></tr>
        <tr><th align="left">Status</th><td>${esc(event?.status || '')}</td></tr>`)}
      ${returnLinesTable(ret)}
      <p>Mark it Received in the Studio once you have it, and refund in Stripe${ret.freeLabel ? '' : ` less the ${ret.postageDeduction != null ? money(ret.postageDeduction) : 'label cost (see Sendcloud: the service gave no price)'} return postage`}.</p>
      <p><a href="${esc(studioLink(ret._id, 'returnRequest'))}">Open the return in the Studio</a></p>`),
  };
}

/* ------------------------------------------------------------------ customer: returns */

const p = (s) => `<p style="margin: 0 0 14px;">${s}</p>`;

export function returnLabelEmail(ret, { pdf, instructions, postage }) {
  const deduction = ret.freeLabel ? '' : `<p style="margin: 18px 0; padding: 14px 16px; background: #f5f3ff; border-left: 4px solid #7c3aed;"><strong>${
    postage != null ? `${money(postage)} return postage will be deducted from your refund.` : 'The cost of this return label will be deducted from your refund.'}</strong></p>`;
  const items = (ret.lines || []).map((l) => `<li>${esc(l.productTitle)} — ${esc([l.format, l.size].filter(Boolean).join(', '))} × ${esc(l.quantity)}</li>`).join('');
  return {
    to: [ret.customerEmail],
    subject: `${testTag()}Your return label — ${ret.returnNumber} — Pixel8 Multimedia`,
    attachments: [{ filename: `return-label-${String(ret.returnNumber || 'label').replace(/[^\w-]/g, '')}.pdf`, content: pdf.toString('base64') }],
    html: card('Your return label is attached', `
      ${p(`Hi ${esc(ret.customerName || 'there')}, we've approved your return for order <strong>${esc(ret.orderNumber)}</strong>. Your label is attached to this email as a PDF.`)}
      <ul style="margin: 0 0 14px; padding-left: 20px;">${items}</ul>
      <h3 style="margin: 22px 0 8px; font-size: 16px; color:#1a1a2e;">How to send it</h3>
      <div style="white-space: pre-wrap; background: #f9fafb; padding: 14px 16px; border-radius: 8px; margin: 0 0 14px;">${esc(instructions || '')}</div>
      ${ret.trackingNumber ? p(`Tracking number: <strong style="font-family: 'Courier New', monospace;">${esc(ret.trackingNumber)}</strong>`) : ''}
      ${deduction}
      ${ret.freeLabel
        ? p("This label is free: you don't pay anything to send it back.")
        : p('Please return the item unused and in its original packaging. We refund within 14 days of receiving it back.')}
      ${p('Any questions, just reply to this email.')}
      <p style="color: #6b7280; margin-top: 24px; font-size: 12px;">Return reference: <strong style="color:#1a1a2e;">${esc(ret.returnNumber)}</strong></p>`),
  };
}

export function returnDeclinedEmail(ret) {
  return {
    to: [ret.customerEmail],
    subject: `${testTag()}About your return request ${ret.returnNumber} — Pixel8 Multimedia`,
    html: card('About your return request', `
      ${p(`Hi ${esc(ret.customerName || 'there')}, thank you for getting in touch about order <strong>${esc(ret.orderNumber)}</strong>.`)}
      ${p("We're sorry, but we aren't able to accept this return:")}
      <div style="white-space: pre-wrap; background: #f9fafb; padding: 14px 16px; border-radius: 8px; margin: 0 0 14px;">${esc(ret.rejectionReason || '')}</div>
      ${p("If your item arrived faulty, damaged or not as described, your rights are not affected — just reply to this email with your order reference and some photos, and we'll put it right.")}
      ${p("If you have any other questions, reply to this email and we'll be happy to help.")}
      <p style="color: #6b7280; margin-top: 24px; font-size: 12px;">Return reference: ${esc(ret.returnNumber)}</p>`),
  };
}
