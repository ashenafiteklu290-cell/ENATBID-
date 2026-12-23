import crypto from 'node:crypto';
import { db } from '../lib/admin.js';

export async function POST(request) {
  const raw = await request.text();
  const time = request.headers.get('verifycheckout-timestamp') || '';
  const got = Buffer.from(request.headers.get('verifycheckout-signature') || '');
  const secret = (process.env.VERIFY_WEBHOOK_SECRET || '').trim();
  const want = Buffer.from('v1=' + crypto.createHmac('sha256', secret).update(`${time}.${raw}`).digest('hex'));
  const fresh = Math.abs(Date.now() / 1000 - Number(time)) <= 300;
  if (!secret || !fresh || got.length !== want.length || !crypto.timingSafeEqual(got, want))
    return new Response('Bad signature', { status: 401 });

  const id = JSON.parse(raw).data?.object?.id;
  if (!id) return new Response('OK');
  const found = await db.collection('entries').where('orderId', '==', id).limit(1).get();
  if (found.empty) return new Response('OK');

  // ask the payment service for the real status
  const res = await fetch(`https://checkoutapi.verify.et/v1/deposits/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${(process.env.PAYMENT_API_KEY || '').trim()}` }
  });
  if (!res.ok) return new Response('Try again', { status: 502 });
  const deposit = (await res.json()).data;

  const ref = found.docs[0].ref;
  await db.runTransaction(async t => {
    const entry = (await t.get(ref)).data();
    if (!entry || entry.status !== 'review') return;
    const bid = (await t.get(db.doc(`bids/${entry.bidId}`))).data();
    const open = bid && bid.status === 'live' && Date.now() < bid.endMs + 600000;
    if (deposit.status === 'succeeded' && open && Number(deposit.amount) >= entry.amount)
      t.update(ref, { status: 'approved', ref: deposit.support_reference || id });
    else if (['failed', 'expired', 'cancelled'].includes(deposit.status))
      t.update(ref, { status: 'rejected' });
  });
  return new Response('OK');
}
