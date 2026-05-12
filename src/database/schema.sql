-- MGChat 多用户管理数据库 (mgchat-multiuser.db)
-- 独立于原有数据库,不影响现有功能!

-- 用户表
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT DEFAULT 'user' CHECK(role IN ('admin', 'user')),
    avatar_url TEXT DEFAULT '',
    status TEXT DEFAULT 'active' CHECK(status IN ('active', 'suspended', 'deleted')),
    settings TEXT DEFAULT '{}',
    agent_config TEXT DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login_at INTEGER,
    last_activity_at INTEGER
);

-- JWT Token黑名单 (用于强制登出)
CREATE TABLE IF NOT EXISTS token_blacklist (
    jti TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_type TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER NOT NULL,
    reason TEXT DEFAULT 'logout',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 会话表 (多用户会话)
CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT DEFAULT 'New Conversation',
    agent_id TEXT DEFAULT 'assistant',
    model TEXT DEFAULT 'qwen3.6-27b',
    hermes_session_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    is_pinned INTEGER DEFAULT 0,
    is_archived INTEGER DEFAULT 0,
    metadata TEXT DEFAULT '{}',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 消息表
CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('system','user','assistant','tool')),
    content TEXT NOT NULL,
    tool_calls TEXT,
    tool_results TEXT,
    tokens_count INTEGER DEFAULT 0,
    model TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
);

-- 技能归集日志表
CREATE TABLE IF NOT EXISTS skill_aggregation_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    executed_at INTEGER NOT NULL,
    source_user_id TEXT NOT NULL,
    skill_name TEXT NOT NULL,
    skill_path TEXT NOT NULL,
    action TEXT DEFAULT 'added' CHECK(action IN ('added', 'updated', 'skipped', 'error')),
    reason TEXT,
    aggregated_by TEXT DEFAULT 'system',
    FOREIGN KEY (source_user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 索引优化
CREATE INDEX IF NOT EXISTS idx_chats_user_id ON chats(user_id);
CREATE INDEX IF NOT EXISTS idx_chats_updated ON chats(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_chat_id ON messages(chat_id);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_skill_agg_executed ON skill_aggregation_log(executed_at);
