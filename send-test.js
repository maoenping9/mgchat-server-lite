const Lark = require('@larksuiteoapi/node-sdk');

async function sendTest() {
  const client = new Lark.Client({
    appId: 'cli_a9f71ed02ef8dcd5',
    appSecret: 'fWfgO9JRKvLWxfDyswtmvg6Zo8jHPBpr'
  });
  
  const chatId = 'oc_ad277e833195e9780db7a62047d6b2a5';
  
  try {
    const response = await client.im.v1.message.create({
      params: {
        receive_id_type: 'chat_id'
      },
      data: {
        receive_id: chatId,
        msg_type: 'text',
        content: JSON.stringify({ 
          text: '🤖 LM2Claw 进化系统测试消息\n\n' +
               'WebSocket连接成功！\n\n' +
               '可用命令:\n' +
               '• 状态 - 查看系统状态\n' +
               '• 帮助 - 显示帮助\n' +
               '• 批准 [ID] - 批准进化方向\n' +
               '• 拒绝 [ID] - 拒绝进化方向'
        })
      }
    });
    
    console.log('Message sent successfully!');
    console.log('Response:', response.data);
  } catch (error) {
    console.error('Failed to send message:', error.message);
  }
}

sendTest();
