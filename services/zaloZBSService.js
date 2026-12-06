const axios   = require('axios');
const { randomUUID } = require("node:crypto");
const supabase = require('../supabase');

// Zalo Notification Service (ZNS) template API endpoint
const ZBS_API = 'https://business.openapi.zalo.me/message/template';

async function getZaloToken() {
  const { data, error } = await supabase.from('app_configs')
    .select('zalo_oa_access_token').eq('id', 1).single();
  if (error) throw new Error("OA_TOKEN_READ_FAILED");
  return data?.zalo_oa_access_token;
}

/**
 * Gửi ZNS template message đến 1 user qua số điện thoại
 * phone format: 84xxxxxxxxx
 */

async function sendZBSMessage({phone,template_id,template_data}) {
  if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
    return {success:false,error:"OA_MESSAGE_DELIVERY_DISABLED"};
  }

  if(typeof phone!=="string" || !/^84[0-9]{9}$/.test(phone)){
    return {success:false,error:"INVALID_ZBS_PHONE"};
  }

  try {
    const token=await getZaloToken();
    if(!token){
      return {success:false,error:"OA_TOKEN_UNAVAILABLE"};
    }

    if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
      return {success:false,error:"OA_MESSAGE_DELIVERY_DISABLED"};
    }

    const res=await axios.post(ZBS_API,{
      phone,
      template_id,
      template_data,
      tracking_id:"ZBS_"+randomUUID()
    },{
      headers:{
        access_token:token,
        "Content-Type":"application/json"
      },
      timeout:12000,
      maxRedirects:0
    });

    return res.data?.error===0
      ? {success:true}
      : {success:false,error:"ZBS_NOT_CONFIRMED"};

  } catch {
    return {
      success:false,
      error:"ZBS_OUTCOME_UNKNOWN"
    };
  }
}

/**
 * Gửi ZBS broadcast đến danh sách users
 * Tự động map biến từ player data
 */
async function sendZBSBroadcast({ user_ids, template_id, extra_vars = {}, store_name = 'Cing Hu Tang Kinh Bắc' }) {
  if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
    return {success:false,error:"OA_MESSAGE_DELIVERY_DISABLED",sent:0,failed:0};
  }


  const invalid=code=>({
    success:false,sent:0,failed:0,error:code
  });

  if (
    !Array.isArray(user_ids) ||
    !user_ids.length ||
    user_ids.length>500 ||
    user_ids.some(id=>
      typeof id!=="string" ||
      !/^0[0-9]{9}$/.test(id)
    )
  ) {
    return invalid("INVALID_ZBS_RECIPIENT_LIST");
  }

  const protectedFields=new Set([
    "customer_name","customer_phone","membership_type",
    "membership_point","membership_point_amount",
    "membership_payment_amount","visit_times","store_name",
    "first_visit","last_visit","birthday","birth_month",
    "__proto__","constructor","prototype"
  ]);

  if(
    !extra_vars ||
    typeof extra_vars!=="object" ||
    Array.isArray(extra_vars) ||
    Object.keys(extra_vars).some(key=>
      protectedFields.has(key)
    )
  ){
    return invalid("INVALID_ZBS_EXTRA_VARS");
  }

  const requested=new Set(user_ids);
  user_ids=[...requested];

  const {data:players,error:qErr}=await supabase
    .from("players")
    .select("user_id, zalo_name, zalo_user_id, crm_tier, total_points, crm_spend_alltime, crm_orders_alltime, first_activated_at, crm_synced_at")
    .in("user_id",user_ids)
    .not("zalo_user_id","is",null);

  if(qErr || !Array.isArray(players)){
    return invalid("ZBS_RECIPIENT_LOOKUP_FAILED");
  }

  const seen=new Set();

  for(const p of players){
    if(
      !requested.has(p?.user_id) ||
      seen.has(p.user_id) ||
      typeof p.zalo_user_id!=="string" ||
      !p.zalo_user_id
    ){
      return invalid("ZBS_RECIPIENT_IDENTITY_CONFLICT");
    }

    seen.add(p.user_id);
  }

  if(seen.size!==requested.size){
    return invalid("ZBS_RECIPIENT_NOT_RESOLVED");
  }

  const birthdayMap=new Map();

  const {data:customers,error:cErr}=await supabase
    .from("customers")
    .select("phone,birthday")
    .in("phone",user_ids)
    .not("birthday","is",null);

  if(cErr || !Array.isArray(customers)){
    return invalid("ZBS_CUSTOMER_LOOKUP_FAILED");
  }

  for(const c of customers){
    if(!requested.has(c.phone) || birthdayMap.has(c.phone)){
      return invalid("ZBS_CUSTOMER_IDENTITY_CONFLICT");
    }
    birthdayMap.set(c.phone,c.birthday);
  }

  const TIER_NAMES = {
    member: 'Thành Viên', loyal: 'Hội Viên Thân Thiết',
    silver: 'Hội Viên Bạc', gold: 'Hội Viên Vàng',
    diamond: 'Hội Viên Kim Cương', partner: 'Đối Tác',
    loyal_partner: 'Đối Tác Thân Thiết',
  };

  let sent = 0, failed = 0, errors = [];

  for (const p of players) {
    // Map biến tự động từ player data
    const template_data = {
      customer_name:            p.zalo_name || 'Quý khách',
      customer_phone:           p.user_id || '',
      membership_type:          TIER_NAMES[p.crm_tier] || 'Thành Viên',
      membership_point:         String(p.total_points || 0),
      membership_point_amount:  new Intl.NumberFormat('vi-VN').format(p.total_points || 0),
      membership_payment_amount: new Intl.NumberFormat('vi-VN').format(p.crm_spend_alltime || 0),
      visit_times:              String(p.crm_orders_alltime || 0),
      store_name:               store_name,
      first_visit:              p.first_activated_at ? new Date(p.first_activated_at).toLocaleDateString('vi-VN') : '',
      last_visit:               p.crm_synced_at ? new Date(p.crm_synced_at).toLocaleDateString('vi-VN') : '',
      birthday:                 birthdayMap.get(p.user_id) || '',
      // Extra vars từ admin (voucher_code, campaign_name, etc.)
      ...extra_vars,
    };

    const phone84 = '84' + p.user_id.replace(/^0/, '');
    const result = await sendZBSMessage({
      phone: phone84,
      template_id,
      template_data,
    });

    if (result.success) sent++;
    else { failed++; errors.push(result.error); }

    // Rate limit - Zalo giới hạn gửi
    await new Promise(r => setTimeout(r, 200));
  }

  return { success: failed===0, sent, failed, errors: errors.slice(0,5) };
}

module.exports = { sendZBSMessage, sendZBSBroadcast };
