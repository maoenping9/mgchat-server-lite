const fetch = require('node-fetch').default || require('node-fetch');

async function testFeishuWebhook() {
  const url = 'https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773';
  
  const payload = {
    msg_type: 'text',
    content: { text: '🔔 LM2Claw 进化系统状态报告\n\n✅ 飞书推送测试成功\n\n系统配置：\n• GPU: RTX 3090 Ti (GPU 1)\n• ClawFeed: 运行中\n• MGChat: 运行中\n\n定时任务：\n• 07:00/18:00 审批推送\n• 每6小时 GitHub/新闻扫描\n• 02:00 GPU训练实验' }
  };

  console.log('=== 测试飞书 Webhook ===');
  console.log('URL:', url);
  console.log('Payload:', JSON.stringify(payload, null, 2));
  
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    
    const result = await response.json();
    console.log('\n=== 响应 ===');
    console.log('Status:', response.status);
    console.log('Result:', JSON.stringify(result, null, 2));
    
    if (result.StatusCode === 0 || result.code === 0) {
      console.log('\n✅ 消息发送成功！');
    } else {
      console.log('\n❌ 消息发送失败！');
    }
  } catch (error) {
    console.error('\n❌ 请求错误:', error.message);
  }
}

testFeishuWebhook();
