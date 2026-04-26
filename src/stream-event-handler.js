const EventEmitter = require('events');

class StreamEventHandler extends EventEmitter {
  constructor(config = {}) {
    super();
    this.queue = config.queue || [];
    this.agentIdCounter = 0;
    this.workflowIdCounter = 0;
    this.callIdCounter = 0;
    this.ws = config.ws;
  }

  _send(event, data) {
    const message = { event, data, timestamp: Date.now() };
    
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(message));
    }
    
    if (this.queue && Array.isArray(this.queue)) {
      this.queue.push(message);
    }
    
    this.emit('event', message);
  }

  startWorkflow(description) {
    const id = `workflow_${++this.workflowIdCounter}`;
    this._send('workflow_start', { id, description });
    return id;
  }

  endWorkflow(workflowId, result = {}) {
    this._send('workflow_end', { id: workflowId, ...result });
  }

  startAgent(name, display = null) {
    const id = `agent_${++this.agentIdCounter}`;
    this._send('agent_start', { id, name, display: display || name });
    return id;
  }

  endAgent(name, agentId, result = {}) {
    this._send('agent_end', { id: agentId, name, ...result });
  }

  startLLM(agentName) {
    this._send('llm_start', { agent: agentName });
  }

  endLLM(agentName, usage = {}) {
    this._send('llm_end', { agent: agentName, usage });
  }

  toolCall(toolName, args, callId = null) {
    const id = callId || `call_${++this.callIdCounter}`;
    this._send('tool_call', { id, tool: toolName, args });
    return id;
  }

  toolResult(toolName, result, callId, error = null) {
    this._send('tool_result', { id: callId, tool: toolName, result: typeof result === 'string' ? result.substring(0, 1000) : result, error });
  }

  message(text, isDelta = true) {
    this._send('message', { text, isDelta });
  }

  thinking(text) {
    this._send('thinking', { text });
  }

  error(error, context = {}) {
    this._send('error', { message: error.message || error, stack: error.stack, ...context });
  }

  progress(current, total, message = '') {
    this._send('progress', { current, total, percent: Math.round((current / total) * 100), message });
  }

  status(status, message = '') {
    this._send('status', { status, message });
  }

  turnStart(turn, maxTurns) {
    this._send('turn_start', { turn, maxTurns });
  }

  turnEnd(turn, result = {}) {
    this._send('turn_end', { turn, ...result });
  }

  tokenUsage(usage) {
    this._send('token_usage', usage);
  }

  done(answer = '') {
    this._send('done', { answer });
  }

  static formatSSE(event, data) {
    return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  }

  toSSE() {
    const events = [];
    this.on('event', (msg) => {
      events.push(StreamEventHandler.formatSSE(msg.event, msg.data));
    });
    return events;
  }
}

module.exports = { StreamEventHandler };
