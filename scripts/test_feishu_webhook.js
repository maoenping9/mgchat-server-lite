const https = require('https');

const url = 'https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773';
const data = JSON.stringify({
  msg_type: 'text',
  content: { text: '🔔 LM2Claw 进化系统状态报告\n\n✅ 飞书推送测试成功\n\n系统配置：\n• GPU: RTX 3090 Ti (GPU 1)\n• ClawFeed: 运行中\n• MGChat: 运行中\n\n定时任务：\n• 07:00/18:00 审批推送\n• 每6小时 GitHub/新闻扫描\n• 02:00 GPU训练实验' }
});

const req = https.request(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
}, res => {
  let body = '';
  res.on('data', c => body += c);
  res.on('end', () => {
    const result = `Status: ${res.statusCode}\nResponse: ${body}\n`;
    require('fs').writeFileSync('/mnt/mep/mgchat/server-lite/feishu_result.txt', result);
    console.log(result);
  });
});

req.on('error', e => {
  const error = `Error: ${e}\n`;
  require('fs').writeFileSync('/mnt/mep/mgchat/server-lite/feishu_result.txt', error);
  console.error(error);
});

req.write(data);
req.end();
