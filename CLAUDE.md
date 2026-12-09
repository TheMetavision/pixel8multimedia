# Pixel8 Multimedia -- agent handoff

---

## Path migration (May 2026)

Generated 2026-05-02 during the Downloads -> Projects migration.

### Path change

- **Old path:** `C:\Users\chris\Downloads\Pixel8 Site`
- **New path:** `C:\Users\chris\Projects\pixel8`

Any older agent instructions, scripts, or notes that reference the old path should be treated as referring to the new path.

### Quick stack reference

- **Brand:** Pixel8 Multimedia
- **Sanity project ID:** `bqb4w421`
- **GitHub remote:** https://github.com/TheMetavision/pixel8multimedia.git
- **Stack:** Astro + Sanity CMS + Netlify (per Metavision house standard)

### Notes

Studio nested at Projects\pixel8\studio\. Favicons now at Projects\pixel8\public\favicons\. Pending: commission function 500 error, Resend DNS verify, domain DNS to Netlify, Sanity build hook, live Stripe keys.


---

## Shipping (Sendcloud via metavision-shipping)

Branch `feat/sendcloud-dispatch`; full write-up, setup and live test plan in
`docs/SHIPPING.md`. Everything Sendcloud is behind `SHIPPING_ENABLED`
(functions) and `SANITY_STUDIO_SHIPPING_ENABLED` (Studio build); hand-dispatch
emails go regardless once the webhook points at the router.

- One Sanity webhook ("Commission Delivery", to be edited into "Pixel8 orders")
  -> `/api/sanity-orders-webhook` routes orders, commissions and return
  requests (`_shared/orders-router.mjs`). The plan allows two webhooks; "Netlify
  rebuild" is the other. Do not plan a third.
- The dispatch email is only ever sent by `_shared/dispatch-email.mjs` (atomic
  claim). Anything that must follow it goes in `afterDispatchEmail()`.
- Alan owns `shipment.status` and `parcelPlan`; the server writes
  `shipmentResult` (and the email stamps) via `_shared/server-patch.mjs`,
  which patches an open draft too.
- Tracking statuses are classified by `_shared/shipping-status.mjs` (status
  NAME first, id only as a fallback; an unrecognised status is quiet), mapped
  onto the stored kinds by `_shared/tracking-status.mjs`. Never add guessed
  ids: 62990 was guessed as "Refused by recipient" and is "At sorting centre".
- Stalls send no webhook: `shipping-sweep` (hourly, `_shared/shipping-sweep.mjs`)
  alerts the team once per stall and stamps `parcels[].stallAlertedAt`.
- Non-secret settings: `_shared/site-config.mjs` (`setting()`), env override.
  Write tokens: `sanityWriteToken()`; SANITY_TOKEN / SANITY_API_TOKEN are
  being retired in favour of SANITY_WRITE_TOKEN. Check the 4 KB function-env
  budget before adding any variable.

---

## Post-delivery sequence (referral + MailerLite)

Branch `feat/post-delivery-sequence`, mirrors Comic Strip Canvas. Once the
order has ACTUALLY reached the buyer -- the carrier's Delivered
(`shipmentResult.state === 'delivered'` / `shipmentResult.deliveredAt`,
written only by the tracking webhook, which calls it) for anything posted,
the download email for digital-only commissions -- never on `status` (set by
hand) or the dispatch email (fix/delivery-truth-from-carrier, after
P8-XLR5CIKB got "Did it arrive safely?" for a parcel never scanned).
Hand-shipped orders with no Sendcloud parcel never start it.
`_shared/post-delivery.mjs` claims
`postDeliveryStartedAt`, creates or reuses the buyer's PIX- code (Stripe,
`_shared/referral.mjs`) and upserts them into MailerLite "P8 - Customers"
(`MAILERLITE_CUSTOMERS_GROUP_ID` in site-config). Pixel8 writes only `name`
and its own `p8_` fields; never CSC's unprefixed shared fields. Buyers who
tick "Don't send me offers or referral emails" (cart drawer, commission
wizard incl. Groupon) get `marketingConsent: 'refused'` and
none of it. A PIX- code used at checkout earns the referrer a THANKS- code
(`_shared/referral-reward.mjs`, both payment webhooks).

Every commission service goes through `CommissionWorkflow.jsx` (the old
`CommissionForm.jsx` is gone). A service with no briefing fields gets the
built-in name, email and photos fields from `src/lib/commission-wizard.mjs`
(no photos for Your Song Your Story: `_shared/commission-photos.mjs`, the
same rule commission-checkout enforces); only `commissionEnabled: false`
shows "Commissions paused". The old service toggles hasDigitalDelivery,
hasPrintOrder and hasFileUpload are gone from the schema.
