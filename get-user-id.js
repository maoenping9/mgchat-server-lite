const fetch = require('node-fetch').default || require('node-fetch');

async function getUserId() {
  const appId = 'cli_a9f71ed02ef8dcd5';
  const appSecret = 'fWfgO9JRKvLWxfDyswtmvg6Zo8jHPBpr';
  const phone = '15067666999';

  try {
    // 1. 获取 access token
    const tokenRes = await fetch('https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app_id: appId,
        app_secret: appSecret
      })
    });
    
    const tokenData = await tokenRes.json();
    
    if (tokenData.code !== 0) {
      console.error('Failed to get token');
      return;
    }
    
    const token = tokenData.tenant_access_token;
    console.log('Token obtained');
    
    // 2. 通过手机号查询用户ID (使用正确的API)
    const userRes = await fetch('https://open.feishu.cn/open-apis/contact/v3/users/get_by_mobile', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        mobile: phone
      })
    });
    
    const userText = await userRes.text();
    console.log('Response status:', userRes.status);
    console.log('Response text:', userText);
    
  } catch (error) {
    console.error('Error:', error.message);
  }
}

getUserId();
