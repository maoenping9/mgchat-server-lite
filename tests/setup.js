// 测试环境全局设置
const path = require('path');

// 设置测试数据目录
process.env.DATA_PATH = path.join(__dirname, '..', 'test-data');
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-jwt-secret-for-testing-only';

// 全局超时
jest.setTimeout(10000);

// 静默日志 (测试时不输出)
global.console = {
    ...console,
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
};
