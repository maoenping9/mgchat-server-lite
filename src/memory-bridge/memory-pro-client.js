class MemoryProClient {
  constructor(config) {
    this.config = config;
    this.baseUrl = config.get('backends.memoryLancedbPro.baseUrl', 'http://localhost:18789');
    this.timeout = config.get('backends.memoryLancedbPro.timeout', 60000);
    this.retryCount = config.get('backends.memoryLancedbPro.retryCount', 2);
    this.healthy = false;
  }

  async healthCheck() {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      
      const res = await fetch(`${this.baseUrl}/health`, {
        signal: controller.signal
      });
      
      clearTimeout(timeoutId);
      this.healthy = res.ok;
      return res.ok;
    } catch (error) {
      this.healthy = false;
      return false;
    }
  }

  async extractMemories(messages, options = {}) {
    const extractionConfig = this.config.get('extraction', {});
    const categories = options.categories || ['preferences', 'entities', 'events', 'cases', 'patterns'];
    
    const prompt = this.buildExtractionPrompt(messages, categories);
    
    try {
      const response = await this.callLLM(prompt, {
        baseUrl: extractionConfig.baseUrl,
        model: extractionConfig.model,
        maxTokens: 2000
      });
      
      const memories = this.parseExtractionResult(response);
      
      if (this.config.get('features.noiseFilter', true)) {
        return this.filterNoise(memories);
      }
      
      return memories;
    } catch (error) {
      console.error('[MemoryProClient] Extraction error:', error.message);
      return [];
    }
  }

  buildExtractionPrompt(messages, categories) {
    const conversationText = messages
      .map(m => `${m.role === 'user' ? '用户' : '助手'}: ${m.content}`)
      .join('\n');

    return `请从以下对话中提取重要记忆信息。

对话内容:
${conversationText}

请按以下分类提取记忆（JSON格式）:
{
  "memories": [
    {
      "category": "${categories.join('"|"')}",
      "abstract": "一句话摘要（不超过50字）",
      "content": "详细内容",
      "confidence": 0.0-1.0
    }
  ]
}

注意：
1. 只提取真正重要的信息，忽略寒暄、简单确认等
2. preferences: 用户偏好设置
3. entities: 重要实体（人名、项目、公司等）
4. events: 重要事件
5. cases: 问题解决方案
6. patterns: 行为模式

请直接返回JSON，不要包含其他内容。`;
  }

  parseExtractionResult(response) {
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return [];
      
      const data = JSON.parse(jsonMatch[0]);
      return (data.memories || []).map(mem => ({
        ...mem,
        id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
        metadata: {
          source: 'smart_extraction',
          confidence: mem.confidence || 0.5
        }
      }));
    } catch (error) {
      console.error('[MemoryProClient] Parse error:', error.message);
      return [];
    }
  }

  filterNoise(memories) {
    return memories.filter(mem => {
      if (mem.confidence < 0.3) return false;
      const abstract = mem.abstract?.toLowerCase() || '';
      const noisePatterns = ['好的', '谢谢', '明白', '了解', '收到', '没问题'];
      if (noisePatterns.some(p => abstract.includes(p))) return false;
      return true;
    });
  }

  async callLLM(prompt, options = {}) {
    const baseUrl = options.baseUrl || this.config.get('extraction.baseUrl');
    const model = options.model || this.config.get('extraction.model');
    
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: options.maxTokens || 2000,
        temperature: 0.3
      })
    });

    if (!response.ok) {
      throw new Error(`LLM API error: ${response.status}`);
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || '';
  }

  async search(query, options = {}) {
    return [];
  }

  async getEmbedding(text) {
    return [];
  }

  async store(memory) {
    return { success: true, id: memory.id || `mem_${Date.now()}` };
  }
}

module.exports = { MemoryProClient };
