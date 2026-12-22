import crypto from 'node:crypto';
import { db } from '../lib/admin.js';

export async function POST(request) {
  const raw = await request.text();
  const got = Buffer.from(request.headers.get('x-pygate-signature') || '');
  const want = Buffer.from('sha256=' + crypto.createHmac('sha256', process.env.PAYMENT_API_KEY).update(raw).digest('hex'));
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want))
    return new Response('Bad signature', { status: 401 });

  const { orderId, status, amount, extractedData, metadata } = JSON.parse(raw);
  if (!metadata?.entryId) return new Response('No entry', { status: 400 });
  const ref = db.doc(`entries/${metadata.entryId}`);
  await db.runTransaction(async t => {
    const entry = (await t.get(ref)).data();
    if (!entry || entry.orderId !== orderId || entry.status !== 'review') return;
    const update = { ref: extractedData?.transactionRef || '', senderName: extractedData?.senderName || '' };
    const bid = (await t.get(db.doc(`bids/${entry.bidId}`))).data();
    const open = bid && bid.status === 'live' && Date.now() < bid.endMs + 600000;
    if (status === 'REJECTED') update.status = 'rejected';
    // late or short payments stay "under review" for the admin to check
    else if (status === 'APPROVED' && open && Number(amount) >= entry.amount) update.status = 'approved';
    t.update(ref, update);
  });
  return new Response('OK');
}
