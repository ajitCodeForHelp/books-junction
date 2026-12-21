const crypto = require('crypto');
const { razorpay } = require('../config');
exports.enabled = () => !!(razorpay.keyId && razorpay.keySecret);
exports.keyId = razorpay.keyId;
exports.createOrder = async (amountRupees, receipt) => {
  const r = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${razorpay.keyId}:${razorpay.keySecret}`).toString('base64') },
    body: JSON.stringify({ amount: Math.round(amountRupees * 100), currency: 'INR', receipt }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error && j.error.description ? j.error.description : 'Payment gateway error');
  return j;
};
exports.verify = (orderId, paymentId, signature) => {
  const expected = crypto.createHmac('sha256', razorpay.keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  return signature && expected.length === signature.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
};
