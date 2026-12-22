'use strict';
// Staged request/response contract. No settlement authority.
const {createHmac, timingSafeEqual} = require('node:crypto');
const fail = (code) => { throw new Error(code); };
function positive(value, code) {
  if (!Number.isSafeInteger(value) || value <= 0) fail(code);
  return value;
}
function keyCheck(key) {
  if (typeof key !== 'string' || !key.length) fail('CHECKSUM_KEY_REQUIRED');
}
function mac(text, key) {
  keyCheck(key);
  return createHmac('sha256', key).update(text, 'utf8').digest('hex');
}
function safeHttps(value) {
  if (typeof value !== 'string' || /[\s&]/.test(value)) fail('RETURN_URL_INVALID');
  let url;
  try { url = new URL(value); } catch { fail('RETURN_URL_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) fail('RETURN_URL_INVALID');
  return value;
}
function createRequest({binding, returnUrl, cancelUrl, now, expiredAt}, key) {
  // Caller must supply durable, previously allocated orderCode; never generate it here.
  if (!binding || typeof binding.transactionCode !== 'string' || !/^PAY-[0-9]+-[0-9A-F]{8}$/.test(binding.transactionCode)) fail('TRANSACTION_CODE_INVALID');
  const orderCode = positive(binding.orderCode, 'ORDER_CODE_INVALID');
  const amount = positive(binding.amount, 'AMOUNT_INVALID');
  if (!['order','wallet_topup'].includes(binding.purpose)) fail('PURPOSE_INVALID');
  positive(now, 'NOW_INVALID');
  positive(expiredAt, 'EXPIRY_INVALID');
  if (expiredAt <= now || expiredAt > 2147483647 || expiredAt > now+900) fail('EXPIRY_INVALID');
  // Fixed neutral description avoids PII and delimiters; VA matching is separate.
  const description = binding.purpose === 'order' ? 'CINGORDER' : 'CINGTOPUP';
  const body = {orderCode,amount,description,returnUrl:safeHttps(returnUrl),cancelUrl:safeHttps(cancelUrl),expiredAt};
  const fields = ['amount','cancelUrl','description','orderCode','returnUrl'];
  return {...body,signature:mac(fields.map(k=>`${k}=${body[k]}`).join('&'),key)};
}
function flatSignedData(data) {
  // Only flat creation responses supported. Query/webhook not implemented.
  if (!data || Object.getPrototypeOf(data) !== Object.prototype) fail('RESPONSE_SHAPE_INVALID');
  return Object.keys(data).sort().map(k=>{
    const v=data[k];
    if ((typeof v==='string'&&v.includes('&')) || !/^[A-Za-z][A-Za-z0-9]*$/.test(k) || (v!==null && !['string','number','boolean'].includes(typeof v)) || (typeof v==='number' && !Number.isSafeInteger(v))) fail('RESPONSE_SHAPE_INVALID');
    return `${k}=${v===null||v==='null'||v==='undefined'?'':v}`;
  }).join('&');
}
function normalizeCreated({binding,request,envelope,key}) {
  if (!binding || !request || request.orderCode!==binding.orderCode || request.amount!==binding.amount) fail('BINDING_MISMATCH');
  if (!envelope || envelope.code!=='00' || typeof envelope.signature!=='string' || !/^[0-9a-fA-F]{64}$/.test(envelope.signature||'')) fail('PROVIDER_RESPONSE_INVALID');
  const d=envelope.data;
  const expected=mac(flatSignedData(d),key);
  if (!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(envelope.signature,'hex'))) fail('SIGNATURE_INVALID');
  if (d.orderCode!==binding.orderCode || d.amount!==binding.amount || d.description!==request.description || d.currency!=='VND') fail('PROVIDER_IDENTITY_MISMATCH');
  if (d.status!=='PENDING') fail('PROVIDER_STATUS_REVIEW_REQUIRED');
  if (typeof d.paymentLinkId!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(d.paymentLinkId)) fail('LINK_ID_INVALID');
  if (d.checkoutUrl!==`https://pay.payos.vn/web/${d.paymentLinkId}`) fail('CHECKOUT_URL_REVIEW_REQUIRED');
  if (typeof d.qrCode!=='string'|| !d.qrCode.length) fail('QR_REQUIRED');
  if (typeof d.bin!=='string'|| !/^\d{6}$/.test(d.bin) || typeof d.accountNumber!=='string'|| !d.accountNumber || typeof d.accountName!=='string'||!d.accountName) fail('RECEIVER_INVALID');
  // Shape compatible with existing orchestrator's provider result. No PAID result possible.
  return {provider:'payos',providerTransactionId:d.paymentLinkId,paymentUrl:d.checkoutUrl,qrContent:d.qrCode,raw:{orderCode:d.orderCode,paymentLinkId:d.paymentLinkId,amount:d.amount,currency:d.currency,status:d.status,checkoutUrl:d.checkoutUrl,qrCode:d.qrCode,bin:d.bin,accountNumber:d.accountNumber,accountName:d.accountName,description:d.description}};
}
module.exports={createRequest,normalizeCreated};
