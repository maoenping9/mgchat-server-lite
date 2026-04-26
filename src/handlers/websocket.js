const { log } = require('../utils/logger');

function createWebSocketHandler(options) {
  const {
    clientManager,
    skillsManager,
    toolManager,
    ragClient,
    CLAW_SERVERS,
    groupManager,
    agentRouter,
    gatewayClients,
    healthCheck,
    getHistory,
    saveMessage,
    broadcastStatus,
    setAgentProcessing,
    getAgentContextWithMemory,
    callOpenClawWebhook,
    callGatewayAgent,
    generateMockResponse,
    streamTextToClientAsync
  } = options;

  async function handlePrivateChat(ws, data) {
    const { clawId, agentId, message, chatId = 'default', nodeId, ragContext: clientRagContext } = data;

    log('INFO', `[私聊] 收到消息: ${clawId}/${agentId}: ${message.substring(0, 50)}...`);

    if (!clawId || !agentId || !message) {
      ws.send(JSON.stringify({ type: 'error', error: '缺少必要参数' }));
      return;
    }

    const installIntent = skillsManager.detectInstallIntent(message);
    if (installIntent) {
      log('INFO', `[SkillInstall] 检测到安装意图: ${installIntent.query}`);
      try {
        const searchResult = await skillsManager.searchSkillhub(installIntent.query);
        if (searchResult.success && searchResult.skills.length > 0) {
          ws.send(JSON.stringify({
            type: 'skill_install_suggest',
            clawId,
            agentId,
            query: installIntent.query,
            suggestions: searchResult.skills.slice(0, 5)
          }));
          return;
        } else {
          ws.send(JSON.stringify({
            type: 'skill_install_result',
            success: false,
            message: `未找到匹配 "${installIntent.query}" 的技能`
          }));
          return;
        }
      } catch (err) {
        log('ERROR', `[SkillInstall] 搜索失败: ${err.message}`);
      }
    }

    const skillMatch = skillsManager.testMatch(message);
    let fullMessage = message;
    if (skillMatch.templates.length > 0) {
      const topMatch = skillMatch.templates[0];
      if (topMatch.template.category === 'cli') {
        try {
          log('INFO', `[ToolManager] 匹配到 CLI 工具: ${topMatch.template.id}`);
          const result = await toolManager.execute(
            topMatch.template.id, 
            {},
            { source: 'internal-skill', clawId, agentId }
          );
          if (result.success && result.result && result.result.stdout) {
            fullMessage = `${message}\n\n[CLI执行结果]:\n${result.result.stdout}\n[CLI执行结果结束]`;
            log('INFO', `[ToolManager] CLI 执行成功，输出长度: ${result.result.stdout.length}`);
          }
        } catch (err) {
          log('WARN', `[ToolManager] CLI 执行失败: ${err.message}`);
        }
      }
    }

    setAgentProcessing(clawId, agentId, true, message.substring(0, 50));

    const ragKeywords = ['知识库', '文档', '请问', '查一下', '资料', '文件', 'wiki', '百科', 'help', '使用说明', '产品信息', '公司', '产品'];
    const messageLower = message.toLowerCase();
    const shouldRag = clientRagContext || ragKeywords.some(k => messageLower.includes(k.toLowerCase()));
    
    if (shouldRag) {
      try {
        const docs = await ragClient.listDocuments();
        if (docs.documents && docs.documents.length > 0) {
          log('INFO', `[RAG] 触发条件满足，检索知识库，文档数: ${docs.documents.length}`);
          const ragResult = await ragClient.query(message, 'mix');
          if (ragResult && ragResult.response) {
            fullMessage = `${message}\n\n[知识库检索结果]:\n${ragResult.response}\n[知识库检索结果结束]\n\n请根据以上知识库内容回答用户问题。如果知识库没有相关信息，请如实告知用户。`;
            log('INFO', `[RAG] 已附加知识库上下文，长度: ${ragResult.response.length}`);
          }
        }
      } catch (err) {
        log('WARN', `[RAG] 自动检索失败: ${err.message}，继续普通对话`);
      }
    }

    await saveMessage(clawId, agentId, 'user', fullMessage, chatId);

    const claw = CLAW_SERVERS.find(c => c.id === clawId);
    if (!claw || !claw.enabled) {
      ws.send(JSON.stringify({ type: 'error', error: `Claw "${clawId}" 未启用或未配置` }));
      return;
    }

    try {
      const history = await getHistory(clawId, agentId, chatId);
      const memoryContext = await getAgentContextWithMemory(clawId, agentId, chatId);

      if (claw.type === 'mock' || claw.type === 'local') {
        ws.send(JSON.stringify({ type: 'stream_start', clawId, agentId, chatId, nodeId }));
        const response = await generateMockResponse(clawId, agentId, fullMessage);
        await streamTextToClientAsync(response.content, (chunk) => {
          ws.send(JSON.stringify({ type: 'stream_chunk', clawId, agentId, chatId, text: chunk, nodeId }));
        });
        ws.send(JSON.stringify({ type: 'stream_end', clawId, agentId, chatId, nodeId }));
        await saveMessage(clawId, agentId, 'assistant', response.content, chatId);
      } else {
        log('INFO', `[私聊] 调用 Gateway: ${clawId}/${agentId}，带VK记忆上下文`);
        await callOpenClawWebhook(clawId, agentId, fullMessage, history, chatId, ws, nodeId, memoryContext);
      }
    } catch (error) {
      log('ERROR', `处理私聊失败: ${error.message}`);
      ws.send(JSON.stringify({ type: 'error', clawId, agentId, error: error.message, nodeId }));
    } finally {
      setAgentProcessing(clawId, agentId, false);
    }
  }

  async function handleGroupMessage(ws, data) {
    const { groupId, from, content, topicId, mentions, nodeId } = data;

    if (!groupId || !content) {
      ws.send(JSON.stringify({ type: 'error', error: '缺少必要参数' }));
      return;
    }

    const group = groupManager.getGroup(groupId);
    if (!group) {
      ws.send(JSON.stringify({ type: 'error', error: '群聊不存在' }));
      return;
    }

    const message = groupManager.addMessage(groupId, {
      from: from || { id: 'user', name: '用户', type: 'user' },
      content,
      mentions: mentions || [],
      timestamp: new Date().toISOString()
    }, topicId);

    broadcastToGroup(groupId, { type: 'group_message', groupId, message });

    const strategy = group.settings?.routingStrategy || 'mention';
    const routingResult = agentRouter.resolveRouting(content, group, strategy);
    
    log('INFO', `[AgentRouter] 群聊 ${groupId} 路由策略: ${strategy}, 结果: ${routingResult.reason}`);
    
    if (routingResult.nextIndex !== undefined) {
      agentRouter.updateGroupRoutingIndex(group, routingResult.nextIndex);
      groupManager.saveGroup(groupId);
    }

    const targetMembers = routingResult.targetMembers;
    
    if (targetMembers.length === 0) {
      log('DEBUG', `[AgentRouter] 无目标成员，跳过回复`);
      return;
    }

    for (const member of targetMembers) {
      if (!member.enabled || member.replyMode === 'manual') {
        continue;
      }

      setTimeout(() => {
        (async () => {
          try {
            const claw = CLAW_SERVERS.find(c => c.id === member.clawId);
            let responseContent;
            
            let messageContent = content;
            if (routingResult.coordinatorMessage) {
              messageContent = routingResult.coordinatorMessage;
            }
            
            if (claw && claw.type !== 'mock' && claw.type !== 'local') {
              const result = await callOpenClawWebhookForGroup(member.clawId, member.agentId, messageContent, groupId);
              responseContent = result.content;
            } else {
              const response = await generateMockResponse(member.clawId, member.agentId, messageContent);
              responseContent = response.content;
            }

            const replyMessage = groupManager.addMessage(groupId, {
              from: {
                id: member.agentId,
                name: member.name || member.agentId,
                type: 'agent',
                clawId: member.clawId,
                agentId: member.agentId
              },
              content: responseContent,
              timestamp: new Date().toISOString()
            }, topicId);

            broadcastToGroup(groupId, { type: 'group_message', groupId, message: replyMessage });
          } catch (e) {
            log('ERROR', `生成回复失败: ${e.message}`);
          }
        })().catch(err => {
          log('ERROR', `[Unhandled] Group message handler error: ${err.message}`);
        });
      }, 500 + Math.random() * 1500);
    }
  }

  async function callOpenClawWebhookForGroup(clawId, agentId, message, groupId) {
    const claw = CLAW_SERVERS.find(s => s.id === clawId);
    if (!claw || !claw.enabled) return { content: '' };

    const gatewayClient = gatewayClients.get(clawId);
    if (!gatewayClient || !gatewayClient.authenticated) {
      throw new Error(`Gateway 客户端 ${clawId} 未连接或未认证`);
    }

    const agent = agentId || claw.defaultAgent || 'main';
    const sessionId = `group-${groupId}`;
    
    log('DEBUG', `[Gateway] 群聊调用 agent: ${agent}, session: ${sessionId}`);

    let fullResponse = '';
    
    return new Promise((resolve, reject) => {
      const onChunk = (text) => {
        fullResponse += text;
      };

      const onEnd = (data) => {
        resolve({ content: fullResponse });
      };

      try {
        callGatewayAgent(clawId, agent, message, sessionId, [], onChunk, onEnd);
      } catch (err) {
        log('ERROR', `[Gateway] 群聊调用失败: ${err.message}`);
        reject(err);
      }
    });
  }

  async function handleRagQuery(ws, data) {
    const { query, mode, nodeId } = data;
    
    if (!query) {
      ws.send(JSON.stringify({ 
        type: 'rag_error', 
        error: '查询内容不能为空',
        nodeId 
      }));
      return;
    }

    try {
      ws.send(JSON.stringify({ 
        type: 'rag_start', 
        nodeId 
      }));

      const result = await ragClient.query(query, mode || 'mix');
      
      if (result.success) {
        ws.send(JSON.stringify({ 
          type: 'rag_result', 
          answer: result.answer,
          sources: result.sources || [],
          nodeId 
        }));
      } else {
        ws.send(JSON.stringify({ 
          type: 'rag_error', 
          error: result.error || '查询失败',
          nodeId 
        }));
      }
    } catch (err) {
      log('ERROR', `RAG 查询失败: ${err.message}`);
      ws.send(JSON.stringify({ 
        type: 'rag_error', 
        error: err.message,
        nodeId 
      }));
    }
  }

  function handleGetRagStatus(ws) {
    ragClient.getStatus().then(status => {
      ws.send(JSON.stringify({ 
        type: 'rag_status', 
        status 
      }));
    }).catch(err => {
      ws.send(JSON.stringify({ 
        type: 'rag_status', 
        status: { error: err.message } 
      }));
    });
  }

  function broadcastToGroup(groupId, message) {
    const group = groupManager.getGroup(groupId);
    if (!group || !group.members) return;
    
    for (const member of group.members) {
      const client = clientManager.getClientByClawId(member.clawId);
      if (client && client.ws && client.ws.readyState === 1) {
        client.ws.send(JSON.stringify(message));
      }
    }
  }

  function handleWebSocketMessage(ws, data) {
    try {
      const parsed = JSON.parse(data);

      switch (parsed.type) {
        case 'ping':
          ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
          break;

        case 'identify':
          ws._clientId = clientManager.addClient(ws, {
            isBrowserClient: parsed.isBrowser || false,
            userId: parsed.userId,
            userAgent: parsed.userAgent
          });
          ws.send(JSON.stringify({ type: 'identified', clientId: ws._clientId }));
          broadcastStatus();
          break;

        case 'register_uni_ai':
          if (parsed.clawId && ws._clientId) {
            clientManager.registerUniAiClient(parsed.clawId, ws._clientId);
            ws.send(JSON.stringify({ type: 'uni_ai_registered', clawId: parsed.clawId }));
            broadcastStatus();
          }
          break;

        case 'private_chat':
          log('INFO', `[WebSocket] 收到 private_chat 消息: ${JSON.stringify(parsed).substring(0, 100)}`);
          handlePrivateChat(ws, parsed);
          break;

        case 'group_message':
          handleGroupMessage(ws, parsed);
          break;

        case 'get_history':
          (async () => {
            const history = await getHistory(parsed.clawId, parsed.agentId, parsed.chatId, parsed.limit || 20);
            ws.send(JSON.stringify({ type: 'history', clawId: parsed.clawId, agentId: parsed.agentId, history }));
          })();
          break;

        case 'get_status':
          broadcastStatus();
          break;

        case 'chat':
          if (parsed.chat_id && parsed.text) {
            const clawId = ws.uniAiClawId || parsed.claw_id || 'default';
            const agentId = parsed.agent_id || 'main';
            handlePrivateChat(ws, {
              clawId,
              agentId,
              message: parsed.text,
              chatId: parsed.chat_id,
              nodeId: parsed.node_id
            });
          }
          break;

        case 'rag_query':
          log('INFO', `[WebSocket] 收到 RAG 查询: ${parsed.query?.substring(0, 50)}...`);
          handleRagQuery(ws, parsed);
          break;

        case 'get_rag_status':
          handleGetRagStatus(ws);
          break;

        default:
          log('DEBUG', `未知消息类型: ${parsed.type}`);
      }
    } catch (error) {
      log('ERROR', `处理消息失败: ${error.message}`);
      try {
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'error', error: error.message }));
        }
      } catch (sendError) {
        log('ERROR', `发送错误响应失败: ${sendError.message}`);
      }
    }
  }

  return {
    handleWebSocketMessage,
    handlePrivateChat,
    handleGroupMessage,
    handleRagQuery,
    handleGetRagStatus,
    broadcastToGroup
  };
}

module.exports = { createWebSocketHandler };
