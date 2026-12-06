const axios  = require('axios');
const supabase = require('../supabase');

/**
 * Lấy Zalo OA access token từ DB
 */
async function getZaloToken() {
  const { data, error } = await supabase.from('app_configs')
    .select('zalo_oa_access_token').eq('id', 1).single();
  if (error) throw new Error("OA_TOKEN_READ_FAILED");
  return data?.zalo_oa_access_token;
}

/**
 * Gửi tin nhắn Zalo OA đến 1 user (cần zalo_user_id)
 */
async function sendZaloOAMessage({ zalo_user_id, title, message }) {
  if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
    return {success:false,error:"OA_MESSAGE_DELIVERY_DISABLED"};
  }

  if (
    typeof zalo_user_id !== "string" ||
    !zalo_user_id ||
    zalo_user_id !== zalo_user_id.trim() ||
    zalo_user_id.length > 128
  ) {
    return {success:false,error:"INVALID_ZALO_RECIPIENT"};
  }
  try {
    const token = await getZaloToken();
    if (!token) throw new Error('No Zalo OA token');

    if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
      return {success:false,error:"OA_MESSAGE_DELIVERY_DISABLED"};
    }

    const res = await axios.post(
      'https://openapi.zalo.me/v3.0/oa/message/cs',
      {
        recipient: { user_id: zalo_user_id },
        message: {
          text: `${title}\n\n${message}`,
        }
      },
      {
        headers: { access_token: token },
        timeout: 12000,
        maxRedirects: 0
      }
    );
    if (res.data?.error !== 0) {
      return {
        success: false,
        error: "ZALO_OA_MESSAGE_NOT_CONFIRMED"
      };
    }

    return { success: true, data: res.data };
  } catch(e) {
    return { success: false, error: "ZALO_OA_MESSAGE_OUTCOME_UNKNOWN" };
  }
}

/**
 * Gửi tin nhắn theo UID (số điện thoại)
 * Zalo Business API - cần được duyệt
 */
async function sendByUID({ phone, title, message }) {
  if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
    return {success:false,error:"OA_MESSAGE_DELIVERY_DISABLED"};
  }

  try {
    // Tìm zalo_user_id từ phone
    const { data: player } = await supabase.from('players')
      .select('zalo_user_id, zalo_name')
      .eq('user_id', phone).single();

    if (!player?.zalo_user_id) {
      return { success: false, error: 'User chưa có zalo_user_id', channel: 'uid' };
    }

    return sendZaloOAMessage({ zalo_user_id: player.zalo_user_id, title, message });
  } catch(e) {
    return { success: false, error: e.message };
  }
}

/**
 * Gửi ZBS - Zalo Broadcast Service
 * Gửi hàng loạt đến followers OA
 */

async function sendZBS({title,message,follower_ids=[]}) {
  if (process.env.CING_ZALO_OA_MESSAGE_DELIVERY_ENABLED !== "true") {
    return {success:false,error:"OA_MESSAGE_DELIVERY_DISABLED",sent:0,failed:0};
  }

  if (
    !Array.isArray(follower_ids) ||
    !follower_ids.length ||
    follower_ids.length>500 ||
    follower_ids.some(uid=>
      typeof uid!=="string" ||
      !uid ||
      uid!==uid.trim() ||
      uid.length>128
    )
  ) {
    return {
      success:false,
      error:"EXPLICIT_FOLLOWERS_REQUIRED",
      sent:0,
      failed:0
    };
  }

  let sent=0,failed=0;

  for(const uid of [...new Set(follower_ids)]){
    const result=await sendZaloOAMessage({
      zalo_user_id:uid,title,message
    });

    if(result.success===true) sent++;
    else failed++;

    await new Promise(r=>setTimeout(r,100));
  }

  return {
    success:failed===0,
    sent,failed,
    channel:"zbs"
  };
}

module.exports = { sendZaloOAMessage, sendByUID, sendZBS };
