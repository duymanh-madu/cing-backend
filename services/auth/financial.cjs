'use strict';
const {randomBytes,createHash}=require('node:crypto');
const {createZaloIdentityVerifier}=require('../../implementation/accepted/zaloAuthService');
const hash=x=>createHash('sha256').update(x).digest('hex');
const mint=k=>k+randomBytes(32).toString('hex');
function requireProof(ok){
  if(!ok)throw Object.assign(Error('DENIED'),{statusCode:401});
}
function createAuthority({pool,provider,requestPool}){
  const verify=createZaloIdentityVerifier(provider);
  async function run(op,token,request,expectedCustomer){
    let subject=null, proof=null, event={};
    if(op==='switch'||op==='end'){
      event=await require('./trustedEvent.cjs').attest(provider,token,op,undefined,undefined,request);
      requireProof(!expectedCustomer || event.customer===expectedCustomer);
    }else
    if(op==='login'||op==='recover'){
      const result=await verify({accessToken:token});
      requireProof(result.success===true);
      subject=result.zaloId;
      event=await require('./trustedEvent.cjs').attest(provider,token,'issue',subject,undefined,request);
      proof=event.proofDigest;
    }else{
      requireProof(typeof token==='string' && (op==='check'?/^fa_[a-f0-9]{64}$/:/^fr_[a-f0-9]{64}$/).test(token));
      proof=hash(token);
    }
    const access=mint('fa_'), refresh=mint('fr_');
    const {rows}=requestPool && op==='check'
      ? await requestPool.query('SELECT public.financial_check($1) AS principal',[proof])
      : await pool.query('SELECT public.financial_event($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) AS principal',
      [op==='logout'?'logout_refresh':op==='end'?'logout':op,event.customer,event.device,event.seq,event.platform,event.prior,subject,proof,hash(access),hash(refresh)]);
    const p=rows[0]?.principal;
    requireProof(p);
    if(['logout','switch','end'].includes(op))return {success:true};
    requireProof(p.session?.platform==='zalo' && p.session.customerId===p.customer?.id &&
      Number.isSafeInteger(p.session.generation));
    return op==='check'?p:{access,refresh,generation:p.session.generation,customerId:p.customer.id};
  }
  return {authenticate:t=>run('check',t),run};
}
function mount(router,options){
  if(options.enabled!==true)return;
  const authority=options.authority || createAuthority(options);
  for(const op of ['login','recover','refresh','logout','switch','end']){
    router.post('/financial/'+op,async(req,res)=>{
      res.set('Cache-Control','no-store');
      try{
        requireProof(!req.headers.authorization && req.is('application/json') &&
          req.body && Object.keys(req.body).length===1 && typeof req.body.token==='string');
        return res.json(await authority.run(op,req.body.token,req));
      }catch(e){
        return res.status(e.statusCode===401?401:503).json({success:false});
      }
    });
  }
  return authority;
}
module.exports={createAuthority,mount};
