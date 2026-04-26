const { log } = require('../utils/logger');

const THINKING_TAG_REGEX = /<non_chex_output>[\s\S]*?<\/non_chex_output>/g;

function filterThinkingContent(fullText) {
  return fullText.replace(THINKING_TAG_REGEX, '').trim();
}

function createGatewayEventHandler(options) {
  const {
    CLAW_SERVERS,
    skillsManager,
    gatewayClients,
    broadcastToAll,
    pendingAiResponses,
    pendingResponseLock,
    ironclawSessions,
    setIronclawSessionWithTimeout,
    clearIronclawSession,
    savePrivateHistory
  } = options;

  function handleIronClawEvent(clawId, evt) {
    log('INFO', `[IronClaw] 事件: ${evt.event}`);
    
    if (evt.event === 'stream_chunk') {
      const payload = evt.payload;
      const threadId = payload.thread_id;
      const content = payload.content || '';
      
      let session = ironclawSessions.get(threadId);
      if (!session) {
        session = { content: '', ws: null, key: null, onChunk: null, onEnd: null };
        setIronclawSessionWithTimeout(threadId, session);
      }
      
      session.content += content;
      
      if (session.onChunk) {
        session.onChunk(content);
      }
      
      if (session.ws && session.key) {
        session.ws.send(JSON.stringify({
          type: 'stream_chunk',
          text: content,
          agentName: 'IronClaw'
        }));
      }
    }
    
    if (evt.event === 'response') {
      const payload = evt.payload;
      const threadId = payload.thread_id;
      const status = payload.status;
      
      const session = ironclawSessions.get(threadId);
      
      if (status === 'completed' || status === 'done') {
        if (session) {
          if (session.ws && session.key) {
            session.ws.send(JSON.stringify({
              type: 'stream_end'
            }));
            
            if (session.content) {
              savePrivateHistory(session.key, session.content);
            }
          }
          if (session.onEnd) {
            session.onEnd({ success: true });
          }
        }
        clearIronclawSession(threadId);
      }
      
      if (status === 'error') {
        if (session) {
          if (session.ws) {
            session.ws.send(JSON.stringify({
              type: 'stream_error',
              error: payload.error || 'IronClaw error'
            }));
          }
          if (session.onEnd) {
            session.onEnd({ error: payload.error || 'IronClaw error' });
          }
        }
        ironclawSessions.delete(threadId);
      }
    }
  }

  async function handleGatewayEvent(clawId, evt) {
    if (evt.event === 'health') {
      const payload = evt.payload;
      if (payload && payload.agents) {
        const claw = CLAW_SERVERS.find(c => c.id === clawId);
        if (claw) {
          log('DEBUG', `[Gateway] health 事件 agents: ${JSON.stringify(payload.agents)}`);
          claw.defaultAgent = payload.defaultAgentId || 'main';
          const localAgents = claw.agents || [];
          claw.gatewayAgents = payload.agents.map(gwAgent => {
            const gwId = gwAgent.agentId || gwAgent.id;
            const localAgent = localAgents.find(a => a.id === gwId);
            return {
              id: gwId,
              name: localAgent?.name || gwAgent.displayName || gwAgent.name || gwId,
              icon: localAgent?.icon || gwAgent.icon || '🤖',
              status: gwAgent.status || 'idle',
              enabled: localAgent?.enabled !== false
            };
          });
          log('INFO', `[Gateway] ${clawId} agents 更新: ${JSON.stringify(claw.gatewayAgents.map(a => a.id))}`);
        }
      }
      return;
    }
    
    if (evt.event === 'tick') {
      return;
    }

    if (evt.event === 'skill_install_request') {
      const payload = evt.payload;
      log('INFO', `[Gateway] 收到技能安装请求: ${JSON.stringify(payload)}`);
      
      const { slug, agentId } = payload;
      
      skillsManager.installSkill(slug).then(async (result) => {
        if (result.success) {
          await skillsManager._loadInstalledSkill(slug);
          skillsManager.addSkillBinding(clawId, agentId, slug);
          
          const client = gatewayClients.get(clawId);
          if (client) {
            client.request('skill_install_result', {
              slug,
              agentId,
              success: true,
              message: '技能安装成功并已绑定'
            });
          }
          
          broadcastToAll({
            type: 'skill_install_notify',
            clawId,
            agentId,
            slug,
            status: 'installed'
          });
          
          log('INFO', `[Gateway] 技能安装成功: ${slug} -> ${clawId}/${agentId}`);
        } else {
          const client = gatewayClients.get(clawId);
          if (client) {
            client.request('skill_install_result', {
              slug,
              agentId,
              success: false,
              error: result.error || '安装失败'
            });
          }
          log('ERROR', `[Gateway] 技能安装失败: ${slug} - ${result.error}`);
        }
      });
      return;
    }

    if (clawId === 'ironclaw') {
      handleIronClawEvent(clawId, evt);
      return;
    }

    if (evt.event === 'agent') {
      const payload = evt.payload;
      log('INFO', `[Gateway] agent 事件: runId=${payload.runId}, stream=${payload.stream}`);
      log('INFO', `[Gateway] pendingAiResponses type: ${typeof pendingAiResponses}, isMap: ${pendingAiResponses instanceof Map}, size: ${pendingAiResponses?.size}`);
      log('INFO', `[Gateway] pendingMap keys: ${JSON.stringify(Array.from(pendingAiResponses.keys()))}`);
      
      if (payload && payload.runId) {
        let pending = null;
        const release = await pendingResponseLock.acquire();
        try {
          pending = pendingAiResponses.get(payload.runId);
          if (!pending && payload.idempotencyKey) {
            pending = pendingAiResponses.get(payload.idempotencyKey);
            if (pending) {
              pendingAiResponses.set(payload.runId, pending);
              pendingAiResponses.delete(payload.idempotencyKey);
              log('DEBUG', `[Gateway] runId 映射(事件): ${payload.idempotencyKey} -> ${payload.runId}`);
            }
          }
          
          if (!pending) {
            for (const [key, data] of pendingAiResponses.entries()) {
              if (key.startsWith('s4j') || payload.runId.includes(key.substring(0, 8))) {
                pending = data;
                pendingAiResponses.set(payload.runId, data);
                pendingAiResponses.delete(key);
                log('DEBUG', `[Gateway] runId 映射(遍历): ${key} -> ${payload.runId}`);
                break;
              }
            }
          }
        } finally {
          release();
        }
        
        if (pending) {
          const stream = payload.stream;
          if (stream === 'content') {
            const text = payload.data?.text || '';
            if (text && pending.onChunk) {
              pending.onChunk(text);
            }
          }
          
          if (stream === 'assistant') {
            const text = payload.data?.text || '';
            const prevLen = pending.assistantLen || 0;
            if (text.length > prevLen) {
              pending.assistantLen = text.length;
              
              const filteredText = filterThinkingContent(text);
              const prevFilteredLen = pending.filteredLen || 0;
              
              if (filteredText.length > prevFilteredLen) {
                const delta = filteredText.substring(prevFilteredLen);
                pending.filteredLen = filteredText.length;
                if (pending.onChunk) {
                  pending.onChunk(delta);
                }
              }
            }
          }
          
          if (stream === 'lifecycle') {
            const phase = payload.data?.phase;
            log('INFO', `[Gateway] lifecycle phase: ${phase}`);
            if (phase === 'end') {
              if (pending.onEnd) {
                pending.onEnd({ success: true });
              }
              const release2 = await pendingResponseLock.acquire();
              try {
                pendingAiResponses.delete(payload.runId);
              } finally {
                release2();
              }
            }
            if (phase === 'error') {
              const errorMsg = payload.data?.error || 'Unknown error';
              log('ERROR', `[Gateway] lifecycle error: ${errorMsg}`);
              if (pending.onEnd) {
                pending.onEnd({ error: errorMsg });
              }
              const release2 = await pendingResponseLock.acquire();
              try {
                pendingAiResponses.delete(payload.runId);
              } finally {
                release2();
              }
            }
          }
          
          if (stream === 'error') {
            const errorMsg = payload.data?.error || payload.error || 'Unknown error';
            log('ERROR', `[Gateway] stream=error received for runId=${payload.runId}, error: ${errorMsg}`);
            if (pending.onEnd) {
              pending.onEnd({ error: errorMsg });
            }
            const release2 = await pendingResponseLock.acquire();
            try {
              pendingAiResponses.delete(payload.runId);
            } finally {
              release2();
            }
          }
        } else {
          log('WARN', `[Gateway] 未找到 runId=${payload.runId} 的 pending 响应`);
        }
      }
      return;
    }

    log('DEBUG', `[Gateway] 未处理的事件: ${evt.event}`);
  }

  return {
    handleGatewayEvent,
    handleIronClawEvent
  };
}

module.exports = { createGatewayEventHandler };
