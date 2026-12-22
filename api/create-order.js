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
    const res = await fetch('https://api.pygate.et/v1/orders', {
      method: 'POST',
      headers: { 'x-api-key': (process.env.PAYMENT_API_KEY || '').trim(), 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
        amount,
        callbackUrl: 'https://enatbid-ten.vercel.app/api/payment-callback',
        description: `Enat Bid: ${bid.title}`,
        expiresInSeconds: 600,
        items: [{ name: bid.title, qty: entry.nums.length, price: bid.fee }],
        metadata: { entryId, userId: user.uid }
      })
    });
    const text = await res.text();
    let order;
    try { order = JSON.parse(text); } catch {
      console.error('PAYMENT REPLY', res.status, res.url, text.slice(0, 300));
      return fail(`Payment service replied with a web page (${res.status})`, 502);
    }
    if (!res.ok || !order.paymentUrl) {
      console.error('PAYMENT REPLY', res.status, text.slice(0, 300));
      return fail(`Payment service error (${res.status})`, 502);
    }
    await ref.update({ orderId: order.orderId, amount });
    return Response.json({ paymentUrl: order.paymentUrl });
  } catch (e) {
    console.error(e);
    return fail('Server error', 500);
  }
}
