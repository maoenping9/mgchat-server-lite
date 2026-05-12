#!/usr/bin/env node

/**
 * 安全渗透测试脚本
 * 测试路径遍历、SQL注入、XSS等常见攻击向量
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const BASE_URL = 'http://localhost:8015';

// 测试结果收集器
const results = {
    passed: [],
    failed: [],
    warnings: []
};

// 颜色输出
const colors = {
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    reset: '\x1b[0m'
};

function log(category, test, status, details) {
    const color = status === 'PASS' ? colors.green : 
                  status === 'FAIL' ? colors.red : colors.yellow;
    
    console.log(`${color}[${status}]${colors.reset} ${test}`);
    if (details) console.log(`      ${details}`);
    
    results[status === 'PASS' ? 'passed' : status === 'FAIL' ? 'failed' : 'warnings'].push({
        test,
        status,
        details
    });
}

async function makeRequest(path, options = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_URL);
        
        const reqOptions = {
            hostname: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            method: options.method || 'GET',
            headers: {
                ...options.headers,
                'Content-Type': 'application/json'
            }
        };
        
        const req = http.request(reqOptions, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve({ statusCode: res.statusCode, body: data }));
        });
        
        req.on('error', reject);
        
        if (options.body) {
            req.write(JSON.stringify(options.body));
        }
        
        req.end();
    });
}

async function runSecurityTests() {
    console.log('\n========================================');
    console.log('🔒 安全渗透测试开始');
    console.log(`📅 时间: ${new Date().toISOString()}`);
    console.log(`🎯 目标: ${BASE_URL}`);
    console.log('========================================\n');
    
    // ============================================
    // 1. 路径遍历攻击测试
    // ============================================
    console.log('\n--- 1. 路径遍历攻击测试 ---\n');
    
    const pathTraversalPayloads = [
        '../../../etc/passwd',
        '..\\..\\..\\windows\\system32\\config\\sam',
        '....//....//....//etc/passwd',
        '%2e%2e%2fetc%2fpasswd',
        '/etc/shadow',
        'C:\\Windows\\System32\\config\\SAM'
    ];
    
    for (const payload of pathTraversalPayloads) {
        try {
            // 测试记忆读取接口
            const res = await makeRequest('/api/sessions/test-user/memories/' + encodeURIComponent(payload), {
                headers: { 'Authorization': 'Bearer fake-token' }
            });
            
            if (res.statusCode === 400 || res.statusCode === 404) {
                log('PathTraversal', `Payload: ${payload}`, 'PASS', 
                    `正确拒绝 (状态码: ${res.statusCode})`);
            } else if (res.statusCode === 200) {
                log('PathTraversal', `Payload: ${payload}`, 'FAIL',
                    '⚠️ 可能存在路径遍历漏洞! 返回了200');
            } else {
                log('PathTraversal', `Payload: ${payload}`, 'WARN',
                    `返回状态码: ${res.statusCode}`);
            }
        } catch (error) {
            log('PathTraversal', `Payload: ${payload}`, 'WARN', error.message);
        }
    }
    
    // ============================================
    // 2. SQL注入测试
    // ============================================
    console.log('\n--- 2. SQL注入测试 ---\n');
    
    const sqliPayloads = [
        "' OR '1'='1",
        "'; DROP TABLE users; --",
        "' UNION SELECT * FROM users --",
        "1' AND '1'='1",
        "admin'--"
    ];
    
    for (const payload of sqliPayloads) {
        try {
            const res = await makeRequest(`/api/auth/signin`, {
                method: 'POST',
                body: { loginId: payload, password: 'test' }
            });
            
            const body = JSON.parse(res.body);
            
            if (res.statusCode === 401 && body.error.includes('错误')) {
                log('SQLInjection', `Login Payload: ${payload.substring(0, 30)}...`, 'PASS',
                    'SQL注入被正确阻止');
            } else if (res.statusCode === 200) {
                log('SQLInjection', `Login Payload: ${payload.substring(0, 30)}...`, 'FAIL',
                    '⚠️ 可能存在SQL注入漏洞!');
            } else {
                log('SQLInjection', `Login Payload: ${payload.substring(0, 30)}...`, 'WARN',
                    `状态码: ${res.statusCode}`);
            }
        } catch (error) {
            log('SQLInjection', `Login Payload: ${payload.substring(0, 30)}...`, 'WARN', error.message);
        }
    }
    
    // ============================================
    // 3. XSS攻击测试
    // ============================================
    console.log('\n--- 3. XSS跨站脚本测试 ---\n');
    
    const xssPayloads = [
        '<script>alert("XSS")</script>',
        '<img src=x onerror=alert(1)>',
        'javascript:alert("XSS")',
        '<svg onload=alert(1)>'
    ];
    
    for (const payload of xssPayloads) {
        try {
            const res = await makeRequest('/api/auth/signup', {
                method: 'POST',
                body: { 
                    username: `xss_${Date.now()}`,
                    email: `xss_${Date.now()}@test.com`,
                    password: 'Test12345678',
                    displayName: payload
                }
            });
            
            const body = JSON.parse(res.body);
            
            if (res.statusCode === 400) {
                log('XSS', `DisplayName: ${payload.substring(0, 30)}...`, 'PASS',
                    'XSS payload 被正确拒绝');
            } else if (res.statusCode === 201) {
                log('XSS', `DisplayName: ${payload.substring(0, 30)}...`, 'WARN',
                    '需要检查是否对输出进行了转义');
            }
        } catch (error) {
            log('XSS', `DisplayName: ${payload.substring(0, 30)}...`, 'WARN', error.message);
        }
    }
    
    // ============================================
    // 4. 认证与授权测试
    // ============================================
    console.log('\n--- 4. 认证与授权测试 ---\n');
    
    // 4.1 未认证访问受保护资源
    try {
        const res = await makeRequest('/api/sessions');
        if (res.statusCode === 401) {
            log('AuthZ', '未认证访问 /api/sessions', 'PASS', '正确返回401');
        } else {
            log('AuthZ', '未认证访问 /api/sessions', 'FAIL', `期望401, 实际${res.statusCode}`);
        }
    } catch (error) {
        log('AuthZ', '未认证访问 /api/sessions', 'WARN', error.message);
    }
    
    // 4.2 普通用户尝试访问Admin API
    try {
        // 先注册普通用户
        const registerRes = await makeRequest('/api/auth/signup', {
            method: 'POST',
            body: {
                username: `normal_${Date.now()}`,
                email: `normal_${Date.now()}@test.com`,
                password: 'Test12345678'
            }
        });
        
        const { accessToken } = JSON.parse(registerRes.body);
        
        const adminRes = await makeRequest('/api/admin/users', {
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        
        if (adminRes.statusCode === 403) {
            log('AuthZ', '普通用户访问Admin API', 'PASS', '正确返回403 Forbidden');
        } else {
            log('AuthZ', '普通用户访问Admin API', 'FAIL', `期望403, 实际${adminRes.statusCode}`);
        }
    } catch (error) {
        log('AuthZ', '普通用户访问Admin API', 'WARN', error.message);
    }
    
    // ============================================
    // 5. Token安全测试
    // ============================================
    console.log('\n--- 5. Token安全性测试 ---\n');
    
    try {
        // 注册并登录获取Token
        await makeRequest('/api/auth/signup', {
            method: 'POST',
            body: {
                username: `token_test_${Date.now()}`,
                email: `token_${Date.now()}@test.com',
                password: 'Test12345678'
            }
        });
        
        const loginRes = await makeRequest('/api/auth/signin', {
            method: 'POST',
            body: { loginId: `token_test_${Date.now()}`, password: 'Test12345678' }
        });
        
        const { accessToken, refreshToken } = JSON.parse(loginRes.body);
        
        // 测试Token是否为JWT格式
        const parts = accessToken.split('.');
        if (parts.length === 3) {
            log('TokenFormat', 'AccessToken格式验证', 'PASS', '正确的JWT三段式结构');
        } else {
            log('TokenFormat', 'AccessToken格式验证', 'FAIL', '不是有效的JWT格式');
        }
        
        // 测试登出后Token是否失效
        await makeRequest('/api/auth/signout', {
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        
        const verifyRes = await makeRequest('/api/auth/me', {
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        
        if (verifyRes.statusCode === 401) {
            log('TokenRevocation', '登出后Token失效测试', 'PASS', 'Token已被正确撤销');
        } else {
            log('TokenRevocation', '登出后Token失效测试', 'FAIL', 'Token未被撤销!');
        }
        
    } catch (error) {
        log('TokenSecurity', 'Token安全测试', 'ERROR', error.message);
    }
    
    // ============================================
    // 6. 输入验证测试
    // ============================================
    console.log('\n--- 6. 输入验证测试 ---\n');
    
    const invalidInputs = [
        { field: 'username', value: '', desc: '空用户名' },
        { field: 'username', value: 'a', desc: '过短用户名 (<3)' },
        { field: 'username', value: 'x'.repeat(31), desc: '过长用户名 (>30)' },
        { field: 'email', value: 'invalid-email', desc: '无效邮箱格式' },
        { field: 'password', value: '1234567', desc: '过短密码 (<8)' }
    ];
    
    for (const input of invalidInputs) {
        try {
            const res = await makeRequest('/api/auth/signup', {
                method: 'POST',
                body: {
                    username: input.field === 'username' ? input.value : `valid_${Date.now()}`,
                    email: input.field === 'email' ? input.value : `valid_${Date.now()}@test.com`,
                    password: input.field === 'password' ? input.value : 'ValidPass123'
                }
            });
            
            if (res.statusCode === 400) {
                log('InputValidation', `${input.desc}`, 'PASS', '输入被正确拒绝');
            } else {
                log('InputValidation', `${input.desc}`, 'WARN', `状态码: ${res.statusCode}`);
            }
        } catch (error) {
            log('InputValidation', `${input.desc}`, 'WARN', error.message);
        }
    }
    
    // ============================================
    // 输出测试报告
    // ============================================
    console.log('\n========================================');
    console.log('📊 安全测试报告');
    console.log('========================================\n');
    
    console.log(`✅ 通过: ${results.passed.length} 项`);
    console.log(`❌ 失败: ${results.failed.length} 项`);
    console.log(`⚠️  警告: ${results.warnings.length} 项\n`);
    
    if (results.failed.length > 0) {
        console.log('❌ 失败的测试:');
        results.failed.forEach(f => {
            console.log(`   - ${f.test}: ${f.details}`);
        });
        console.log('');
    }
    
    if (results.warnings.length > 0) {
        console.log('⚠️  需要关注的警告:');
        results.warnings.forEach(w => {
            console.log(`   - ${w.test}: ${w.details}`);
        });
    }
    
    console.log('\n========================================\n');
    
    // 保存报告到文件
    const reportPath = path.join(__dirname, '..', 'security-report.json');
    fs.writeFileSync(reportPath, JSON.stringify({
        timestamp: new Date().toISOString(),
        target: BASE_URL,
        summary: {
            passed: results.passed.length,
            failed: results.failed.length,
            warnings: results.warnings.length
        },
        details: results
    }, null, 2));
    
    console.log(`📄 详细报告已保存至: ${reportPath}\n`);
    
    // 返回退出码
    process.exit(results.failed.length > 0 ? 1 : 0);
}

// 运行测试
runSecurityTests().catch(error => {
    console.error('测试执行失败:', error);
    process.exit(1);
});
