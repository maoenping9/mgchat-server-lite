#!/usr/bin/env node
const https = require('https');

const url = 'https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773';
const data = JSON.stringify({
  msg_type: 'text',
  content: { text: '🔔 LM2Claw进化系统测试消息 - 请确认收到' }
});

console.log('Sending to:', url);
console.log('Data:', data);

const req = https.request(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
}, res => {
  console.log('Status:', res.statusCode);
  let body = '';
  res.on('data', c => body += c);
  res.on('end', () => {
    console.log('Response:', body);
    process.exit(0);
  });
});

req.on('error', e => {
  console.error('Error:', e);
  process.exit(1);
});

req.write(data);
req.end();
