'use strict';
const {createHash}=require('node:crypto');
const {verifyWebhook}=require('../../implementation/payosV1/evidence');
// Digest of the typed, sorted data entries in payOS's published payment webhook example.
// https://payos.vn/docs/tich-hop-webhook/kiem-tra-du-lieu-voi-signature/
// An unfamiliar payload must never be acknowledged by this registration handler.
const sampleDigest='45f0103d6a9dd6e2572f9f9cf0493986c3288a41b6706e2d6487d5e7c7ef7f29';
const path='/api/payment/payos/webhook';
function mountRegistration(app,express){
 const parse=express.json({limit:131072,strict:true,inflate:false});
 app.post(path,(req,res,next)=>{
  res.set('Cache-Control','no-store');
  const reject=status=>res.status(status).json({success:false});
  if(req.originalUrl!==path||!req.is('application/json'))return reject(400);
  parse(req,res,err=>{
   if(err)return reject(err.status===413?413:400);
   const key=process.env.PAYOS_CHECKSUM_KEY;
   if(typeof key!=='string'||!key.trim())return reject(503);
   const envelope=req.body;
   let digest;
   try{
    verifyWebhook(envelope,key);
    const entries=Object.keys(envelope.data).sort().map(k=>[k,envelope.data[k]]);
    digest=createHash('sha256').update(JSON.stringify(entries)).digest('hex');
   }catch{return reject(400)}
   if(digest===sampleDigest){
    if(envelope.success!==true||envelope.code!=='00'||envelope.desc!=='success'||
       Object.keys(envelope).sort().join(',')!=='code,data,desc,signature,success')return reject(400);
    return res.status(200).json({success:true});
   }
   // No payment can be acknowledged here. Retain the normal settlement path.
   if(!req.app.locals.walletPayos)return res.status(503).json({success:false,code:'WALLET_DISABLED'});
   return next();
  });
 });
}
module.exports={mountRegistration};
