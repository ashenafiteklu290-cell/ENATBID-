import { db, auth } from '../lib/admin.js';
const fail = (error, status = 400) => Response.json({ error }, { status });

export async function POST(request) {
  try {
    const token = (request.headers.get('authorization') || '').replace('Bearer ', '');
    const user = await auth.verifyIdToken(token);
    const { entryId } = await request.json();
    const ref = db.doc(`entries/${entryId}`);
    const entry = (await ref.get()).data();
    if (!entry || entry.uid !== user.uid || entry.status !== 'review') return fail('Entry not found', 404);
    const bid = (await db.doc(`bids/${entry.bidId}`).get()).data();
    if (!bid || bid.status !== 'live' || Date.now() >= bid.endMs) return fail('This bid has ended');
    const ok = entry.nums.every(n => typeof n === 'number' && n >= (bid.min || 0.01) && n <= bid.max);
    if (!ok || new Set(entry.nums).size !== entry.nums.length) return fail('Invalid numbers');

    const amount = Math.round(bid.fee * entry.nums.length * 100) / 100;
    const res = await fetch('https://checkoutapi.verify.et/v1/deposits', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${(process.env.PAYMENT_API_KEY || '').trim()}`,
        'Content-Type': 'application/json',
        'VerifyCheckout-Version': '2026-06-01',
        'Idempotency-Key': `entry_${entryId}`
      },
      body: JSON.stringify({
        merchant_customer_id: user.uid,
        amount: amount.toFixed(2),
        currency: 'ETB',
                return_url: 'https://enatbid.online/'
      })
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.data?.checkout_url) {
      console.error('PAYMENT REPLY', res.status, JSON.stringify(out.error || out));
      return fail(`Payment service error (${res.status} ${out.error?.code || ''})`, 502);
    }
    await ref.update({ orderId: out.data.id, amount });
    return Response.json({ paymentUrl: out.data.checkout_url });
  } catch (e) {
    console.error(e);
    return fail('Server error', 500);
  }
}
