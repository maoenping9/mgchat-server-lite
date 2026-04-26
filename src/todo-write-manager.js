const STATUS = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed'
};

const PRIORITY = {
  HIGH: 'high',
  MEDIUM: 'medium',
  LOW: 'low'
};

class TodoWriteManager {
  constructor(agentStateManager) {
    this.agentStateManager = agentStateManager;
    this.todos = new Map();
    this._initDB();
  }

  _initDB() {
    if (this.agentStateManager && this.agentStateManager.store) {
      const db = this.agentStateManager.store.db;
      if (db) {
        try {
          db.exec(`
            CREATE TABLE IF NOT EXISTS todos (
              id TEXT PRIMARY KEY,
              claw_id TEXT NOT NULL,
              agent_id TEXT NOT NULL,
              content TEXT NOT NULL,
              status TEXT DEFAULT 'pending',
              priority TEXT DEFAULT 'medium',
              created_at INTEGER,
              updated_at INTEGER
            )
          `);
          db.exec(`CREATE INDEX IF NOT EXISTS idx_todos_claw_agent ON todos(claw_id, agent_id)`);
        } catch (e) {
          console.error('[TodoWriteManager] DB init error:', e.message);
        }
      }
    }
  }

  planFromMessage(message, options = {}) {
    const { clawId, agentId } = options;
    const todos = [];
    
    const taskPatterns = [
      { pattern: /帮我(.+?)(?:，|。|$)/i, priority: 'high' },
      { pattern: /请(.+?)(?:，|。|$)/i, priority: 'high' },
      { pattern: /需要(.+?)(?:，|。|$)/i, priority: 'medium' },
      { pattern: /分析(.+?)(?:，|。|$)/i, priority: 'medium' },
      { pattern: /查询(.+?)(?:，|。|$)/i, priority: 'medium' },
      { pattern: /写(.+?)(?:，|。|$)/i, priority: 'medium' },
      { pattern: /检查(.+?)(?:，|。|$)/i, priority: 'low' }
    ];

    const detectedTasks = [];
    for (const { pattern, priority } of taskPatterns) {
      const matches = message.matchAll(new RegExp(pattern.source, 'gi'));
      for (const match of matches) {
        if (match[1] && match[1].trim()) {
          detectedTasks.push({
            content: match[1].trim(),
            priority
          });
        }
      }
    }

    if (detectedTasks.length === 0) {
      const sentences = message.split(/[。！？\n]/).filter(s => s.trim().length > 5);
      for (const sentence of sentences.slice(0, 3)) {
        detectedTasks.push({
          content: sentence.trim(),
          priority: 'medium'
        });
      }
    }

    if (detectedTasks.length === 0) {
      detectedTasks.push({
        content: message.substring(0, 50),
        priority: 'medium'
      });
    }

    for (let i = 0; i < detectedTasks.length; i++) {
      const task = detectedTasks[i];
      const todo = {
        id: `todo-${Date.now()}-${i}`,
        content: task.content,
        status: STATUS.PENDING,
        priority: task.priority,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      todos.push(todo);
      
      if (clawId && agentId) {
        this._saveTodo(clawId, agentId, todo);
      }
    }

    return todos;
  }

  setStatus(todoId, status, options = {}) {
    const { clawId, agentId } = options;
    
    if (!Object.values(STATUS).includes(status)) {
      throw new Error(`Invalid status: ${status}`);
    }

    let todo = this.todos.get(todoId);
    
    if (!todo && clawId && agentId) {
      todo = this._loadTodo(clawId, agentId, todoId);
    }

    if (!todo) {
      throw new Error(`Todo not found: ${todoId}`);
    }

    todo.status = status;
    todo.updatedAt = Date.now();
    
    this.todos.set(todoId, todo);
    
    if (clawId && agentId) {
      this._updateTodoStatus(clawId, agentId, todoId, status);
    }

    return todo;
  }

  getTodos(clawId, agentId) {
    const todos = [];
    
    if (this.agentStateManager && this.agentStateManager.store) {
      const db = this.agentStateManager.store.db;
      if (db) {
        try {
          const stmt = db.prepare(`
            SELECT * FROM todos 
            WHERE claw_id = ? AND agent_id = ?
            ORDER BY created_at ASC
          `);
          const rows = stmt.all(clawId, agentId);
          for (const row of rows) {
            todos.push({
              id: row.id,
              content: row.content,
              status: row.status,
              priority: row.priority,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            });
          }
        } catch (e) {
          console.error('[TodoWriteManager] getTodos error:', e.message);
        }
      }
    }

    for (const [id, todo] of this.todos) {
      if (!todos.find(t => t.id === id)) {
        todos.push(todo);
      }
    }

    return todos;
  }

  addTodo(clawId, agentId, content, priority = PRIORITY.MEDIUM) {
    const todo = {
      id: `todo-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      content,
      status: STATUS.PENDING,
      priority,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    this.todos.set(todo.id, todo);
    this._saveTodo(clawId, agentId, todo);

    return todo;
  }

  removeTodo(todoId, options = {}) {
    const { clawId, agentId } = options;
    
    this.todos.delete(todoId);
    
    if (clawId && agentId && this.agentStateManager && this.agentStateManager.store) {
      const db = this.agentStateManager.store.db;
      if (db) {
        try {
          db.prepare('DELETE FROM todos WHERE id = ?').run(todoId);
        } catch (e) {
          console.error('[TodoWriteManager] removeTodo error:', e.message);
        }
      }
    }

    return true;
  }

  clearTodos(clawId, agentId) {
    const keysToDelete = [];
    for (const [id, todo] of this.todos) {
      keysToDelete.push(id);
    }
    for (const key of keysToDelete) {
      this.todos.delete(key);
    }

    if (this.agentStateManager && this.agentStateManager.store) {
      const db = this.agentStateManager.store.db;
      if (db) {
        try {
          db.prepare('DELETE FROM todos WHERE claw_id = ? AND agent_id = ?').run(clawId, agentId);
        } catch (e) {
          console.error('[TodoWriteManager] clearTodos error:', e.message);
        }
      }
    }

    return true;
  }

  markAllCompleted(clawId, agentId) {
    const todos = this.getTodos(clawId, agentId);
    const updated = [];
    
    for (const todo of todos) {
      if (todo.status !== STATUS.COMPLETED) {
        const updatedTodo = this.setStatus(todo.id, STATUS.COMPLETED, { clawId, agentId });
        updated.push(updatedTodo);
      }
    }

    return updated;
  }

  getActiveTodo(clawId, agentId) {
    const todos = this.getTodos(clawId, agentId);
    return todos.find(t => t.status === STATUS.IN_PROGRESS) || null;
  }

  getNextPending(clawId, agentId) {
    const todos = this.getTodos(clawId, agentId);
    return todos.find(t => t.status === STATUS.PENDING) || null;
  }

  getProgress(clawId, agentId) {
    const todos = this.getTodos(clawId, agentId);
    const total = todos.length;
    const completed = todos.filter(t => t.status === STATUS.COMPLETED).length;
    const inProgress = todos.filter(t => t.status === STATUS.IN_PROGRESS).length;
    const pending = todos.filter(t => t.status === STATUS.PENDING).length;

    return {
      total,
      completed,
      inProgress,
      pending,
      percentage: total > 0 ? Math.round((completed / total) * 100) : 0
    };
  }

  _saveTodo(clawId, agentId, todo) {
    if (this.agentStateManager && this.agentStateManager.store) {
      const db = this.agentStateManager.store.db;
      if (db) {
        try {
          db.prepare(`
            INSERT OR REPLACE INTO todos (id, claw_id, agent_id, content, status, priority, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(todo.id, clawId, agentId, todo.content, todo.status, todo.priority, todo.createdAt, todo.updatedAt);
        } catch (e) {
          console.error('[TodoWriteManager] _saveTodo error:', e.message);
        }
      }
    }
    this.todos.set(todo.id, todo);
  }

  _loadTodo(clawId, agentId, todoId) {
    if (this.agentStateManager && this.agentStateManager.store) {
      const db = this.agentStateManager.store.db;
      if (db) {
        try {
          const row = db.prepare(`
            SELECT * FROM todos WHERE id = ? AND claw_id = ? AND agent_id = ?
          `).get(todoId, clawId, agentId);
          
          if (row) {
            return {
              id: row.id,
              content: row.content,
              status: row.status,
              priority: row.priority,
              createdAt: row.created_at,
              updatedAt: row.updated_at
            };
          }
        } catch (e) {
          console.error('[TodoWriteManager] _loadTodo error:', e.message);
        }
      }
    }
    return null;
  }

  _updateTodoStatus(clawId, agentId, todoId, status) {
    if (this.agentStateManager && this.agentStateManager.store) {
      const db = this.agentStateManager.store.db;
      if (db) {
        try {
          db.prepare(`
            UPDATE todos SET status = ?, updated_at = ? 
            WHERE id = ? AND claw_id = ? AND agent_id = ?
          `).run(status, Date.now(), todoId, clawId, agentId);
        } catch (e) {
          console.error('[TodoWriteManager] _updateTodoStatus error:', e.message);
        }
      }
    }
  }
}

module.exports = { TodoWriteManager, STATUS, PRIORITY };
