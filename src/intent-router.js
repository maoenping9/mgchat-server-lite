class IntentRouter {
  constructor() {
    this.routes = new Map();
    this._registerDefaultRoutes();
  }

  _registerDefaultRoutes() {
    this.routes.set('chat', {
      pattern: /^(chat|聊天|对话)/i,
      handler: 'handleChat',
      priority: 0
    });
    this.routes.set('command', {
      pattern: /^\/(\w+)/i,
      handler: 'handleCommand',
      priority: 10
    });
    this.routes.set('task', {
      pattern: /^(task|任务|执行)/i,
      handler: 'handleTask',
      priority: 5
    });
    this.routes.set('query', {
      pattern: /^(query|查询|搜索)/i,
      handler: 'handleQuery',
      priority: 5
    });
  }

  route(message) {
    if (!message || typeof message !== 'string') {
      return { type: 'chat', handler: 'handleChat', match: null };
    }

    const sortedRoutes = Array.from(this.routes.entries())
      .sort((a, b) => (b[1].priority || 0) - (a[1].priority || 0));

    for (const [type, route] of sortedRoutes) {
      const pattern = route.pattern;
      if (pattern && pattern.test(message)) {
        const match = message.match(pattern);
        return {
          type,
          handler: route.handler,
          match,
          groups: match?.groups || null
        };
      }
    }

    return { type: 'chat', handler: 'handleChat', match: null };
  }

  registerRoute(type, pattern, handler, options = {}) {
    if (!type || typeof type !== 'string') {
      throw new Error('路由类型必须是非空字符串');
    }
    if (!(pattern instanceof RegExp)) {
      throw new Error('模式必须是正则表达式');
    }
    if (!handler || typeof handler !== 'string') {
      throw new Error('处理器名称必须是非空字符串');
    }

    this.routes.set(type, {
      pattern,
      handler,
      priority: options.priority || 0,
      description: options.description || ''
    });

    return this;
  }

  unregisterRoute(type) {
    return this.routes.delete(type);
  }

  getRoute(type) {
    return this.routes.get(type);
  }

  hasRoute(type) {
    return this.routes.has(type);
  }

  listRoutes() {
    return Array.from(this.routes.entries()).map(([type, route]) => ({
      type,
      handler: route.handler,
      priority: route.priority || 0,
      description: route.description || ''
    }));
  }

  clearRoutes() {
    this.routes.clear();
    return this;
  }

  routeMultiple(message) {
    if (!message || typeof message !== 'string') {
      return [{ type: 'chat', handler: 'handleChat', match: null }];
    }

    const results = [];
    const sortedRoutes = Array.from(this.routes.entries())
      .sort((a, b) => (b[1].priority || 0) - (a[1].priority || 0));

    for (const [type, route] of sortedRoutes) {
      const pattern = route.pattern;
      if (pattern && pattern.test(message)) {
        const match = message.match(pattern);
        results.push({
          type,
          handler: route.handler,
          match,
          groups: match?.groups || null
        });
      }
    }

    return results.length > 0 ? results : [{ type: 'chat', handler: 'handleChat', match: null }];
  }

  matchPattern(type, message) {
    const route = this.routes.get(type);
    if (!route || !route.pattern) {
      return null;
    }

    if (route.pattern.test(message)) {
      return message.match(route.pattern);
    }

    return null;
  }

  getHandler(type) {
    const route = this.routes.get(type);
    return route ? route.handler : null;
  }
}

module.exports = { IntentRouter };
