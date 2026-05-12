#!/usr/bin/env node

/**
 * 性能压测脚本
 * 测试高并发场景下的系统稳定性
 */

const http = require('http');
const { performance } = require('perf_hooks');

const BASE_URL = 'http://localhost:8015';

// 配置
const CONFIG = {
    // 并发用户数
    concurrentUsers: [10, 50, 100],
    // 每个用户的请求数
    requestsPerUser: 20,
    // 请求间隔 (ms)
    requestInterval: 100,
    // 超时时间 (ms)
    timeout: 30000
};

// 结果收集
const results = {
    tests: [],
    summary: {}
};

async function makeRequest(path, options = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_URL);
        
        const req = http.request({
            hostname: url.hostname,
            port: url.port,
            path: url.pathname + (url.search || ''),
            method: options.method || 'GET',
            headers: options.headers || {},
            timeout: CONFIG.timeout
        }, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve({
                statusCode: res.statusCode,
                body: data,
                headers: res.headers
            }));
        });
        
        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy(new Error('Request timeout'));
        });
        
        if (options.body) {
            req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
        }
        
        req.end();
    });
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// 模拟单个用户的行为
async function simulateUser(userId, token) {
    const userResults = {
        userId,
        requests: [],
        errors: [],
        startTime: performance.now()
    };
    
    for (let i = 0; i < CONFIG.requestsPerUser; i++) {
        const reqStart = performance.now();
        
        try {
            // 随机选择一个API端点进行测试
            const endpoints = [
                '/api/health',
                '/api/agents'
            ];
            
            const endpoint = endpoints[Math.floor(Math.random() * endpoints.length)];
            
            const headers = {};
            if (token && Math.random() > 0.3) {
                headers['Authorization'] = `Bearer ${token}`;
            }
            
            const response = await makeRequest(endpoint, { headers });
            
            const reqEnd = performance.now();
            const duration = reqEnd - reqStart;
            
            userResults.requests.push({
                endpoint,
                statusCode: response.statusCode,
                duration,
                timestamp: Date.now()
            });
            
        } catch (error) {
            userResults.errors.push({
                error: error.message,
                timestamp: Date.now()
            });
        }
        
        // 请求间随机延迟
        if (i < CONFIG.requestsPerUser - 1) {
            await sleep(CONFIG.requestInterval + Math.random() * 50);
        }
    }
    
    userResults.endTime = performance.now();
    userResults.totalDuration = userResults.endTime - userResults.startTime;
    
    return userResults;
}

// 运行并发测试
async function runConcurrencyTest(concurrentCount) {
    console.log(`\n📊 开始并发测试: ${concurrentCount} 并发用户\n`);
    
    const testStart = performance.now();
    const users = [];
    
    // 创建并发用户
    const promises = [];
    for (let i = 0; i < concurrentCount; i++) {
        promises.push(simulateUser(i, null));  // 不使用Token测试公开API
    }
    
    // 等待所有用户完成
    const userResults = await Promise.all(promises);
    
    const testEnd = performance.now();
    const totalDuration = testEnd - testStart;
    
    // 统计结果
    let totalRequests = 0;
    let successfulRequests = 0;
    let failedRequests = 0;
    let totalResponseTime = 0;
    let minResponseTime = Infinity;
    let maxResponseTime = 0;
    const responseTimes = [];
    let totalErrors = 0;
    
    userResults.forEach(user => {
        totalRequests += user.requests.length;
        totalErrors += user.errors.length;
        
        user.requests.forEach(req => {
            totalResponseTime += req.duration;
            responseTimes.push(req.duration);
            
            if (req.statusCode >= 200 && req.statusCode < 400) {
                successfulRequests++;
            } else {
                failedRequests++;
            }
            
            if (req.duration < minResponseTime) minResponseTime = req.duration;
            if (req.duration > maxResponseTime) maxResponseTime = req.duration;
        });
    });
    
    // 计算统计数据
    const avgResponseTime = totalRequests > 0 ? totalResponseTime / totalRequests : 0;
    responseTimes.sort((a, b) => a - b);
    const p50Index = Math.floor(responseTimes.length * 0.5);
    const p90Index = Math.floor(responseTimes.length * 0.9);
    const p99Index = Math.floor(responseTimes.length * 0.99);
    const p50 = responseTimes[p50Index] || 0;
    const p90 = responseTimes[p90Index] || 0;
    const p99 = responseTimes[p99Index] || 0;
    
    const throughput = (totalRequests / (totalDuration / 1000)).toFixed(2); // 请求/秒
    const errorRate = ((totalErrors / (totalRequests + totalErrors)) * 100).toFixed(2);
    const successRate = ((successfulRequests / totalRequests) * 100).toFixed(2);
    
    const result = {
        concurrentUsers: concurrentCount,
        totalRequests,
        successfulRequests,
        failedRequests,
        totalErrors,
        successRate: `${successRate}%`,
        errorRate: `${errorRate}%`,
        throughput: `${throughput} req/s`,
        duration: `${(totalDuration / 1000).toFixed(2)}s`,
        responseTime: {
            avg: `${avgResponseTime.toFixed(2)}ms`,
            min: `${minResponseTime.toFixed(2)}ms`,
            max: `${maxResponseTime.toFixed(2)}ms`,
            p50: `${p50.toFixed(2)}ms`,
            p90: `${p90.toFixed(2)}ms`,
            p99: `${p99.toFixed(2)}ms`
        }
    };
    
    results.tests.push(result);
    
    // 输出结果
    console.log(`📈 并发数: ${concurrentCount}`);
    console.log(`   总请求数: ${totalRequests}`);
    console.log(`   成功请求: ${successfulRequests} (${successRate}%)`);
    console.log(`   失败请求: ${failedRequests}`);
    console.log(`   错误数量: ${totalErrors} (${errorRate}%)`);
    console.log(`   吞吐量: ${throughput} req/s`);
    console.log(`   总耗时: ${(totalDuration / 1000).toFixed(2)}s`);
    console.log(`\n   响应时间统计:`);
    console.log(`     平均: ${result.responseTime.avg}`);
    console.log(`     最小: ${result.responseTime.min}`);
    console.log(`     最大: ${result.responseTime.max}`);
    console.log(`     P50:  ${result.responseTime.p50}`);
    console.log(`     P90:  ${result.responseTime.p90}`);
    console.log(`     P99:  ${result.responseTime.p99}\n`);
    
    return result;
}

// 内存监控
function getMemoryUsage() {
    const mem = process.memoryUsage();
    return {
        rss: `${(mem.rss / 1024 / 1024).toFixed(2)} MB`,
        heapUsed: `${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB`,
        heapTotal: `${(mem.heapTotal / 1024 / 1024).toFixed(2)} MB`
    };
}

// 主测试流程
async function main() {
    console.log('\n========================================');
    console.log('⚡ 性能压测开始');
    console.log(`📅 时间: ${new Date().toISOString()}`);
    console.log(`🎯 目标: ${BASE_URL}`);
    console.log('========================================\n');
    
    console.log('⚙️  测试配置:');
    console.log(`   并发级别: ${CONFIG.concurrentUsers.join(', ')}`);
    console.log(`   每用户请求数: ${CONFIG.requestsPerUser}`);
    console.log(`   请求间隔: ${CONFIG.requestInterval}ms`);
    console.log(`   超时时间: ${CONFIG.timeout / 1000}s\n`);
    
    console.log('💻 系统资源:', getMemoryUsage(), '\n');
    
    // 执行不同并发级别的测试
    for (const concurrency of CONFIG.concurrentUsers) {
        await runConcurrencyTest(concurrency);
        
        // 等待系统恢复
        console.log('⏳ 等待3秒让系统恢复...\n');
        await sleep(3000);
    }
    
    // 输出总结报告
    console.log('========================================');
    console.log('📊 性能压测总结报告');
    console.log('========================================\n');
    
    results.tests.forEach((test, index) => {
        console.log(`${index + 1}. 并发 ${test.concurrentUsers} 用户:`);
        console.log(`   吞吐量: ${test.throughput}`);
        console.log(`   成功率: ${test.successRate}`);
        console.log(`   P99延迟: ${test.responseTime.p99}`);
        console.log('');
    });
    
    // 性能建议
    console.log('💡 性能优化建议:\n');
    
    results.tests.forEach(test => {
        if (parseFloat(test.responseTime.p99) > 500) {
            console.log(`   ⚠️  并发${test.concurrentUsers}用户时P99延迟过高 (${test.responseTime.p99})`);
            console.log(`      建议: 增加数据库连接池大小或启用缓存\n`);
        }
        
        if (parseFloat(test.successRate) < 95) {
            console.log(`   ⚠️  并发${test.concurrentUsers}用户时成功率低 (${test.successRate})`);
            console.log(`      建议: 增加超时时间或优化错误处理\n`);
        }
        
        if (parseFloat(test.errorRate) > 5) {
            console.log(`   ⚠️  并发${test.concurrentUsers}用户时错误率较高 (${test.errorRate})`);
            console.log(`      建议: 检查资源限制和连接池配置\n`);
        }
    });
    
    // 保存完整报告
    const fs = require('fs');
    const reportPath = require('path').join(__dirname, '..', 'performance-report.json');
    
    fs.writeFileSync(reportPath, JSON.stringify({
        timestamp: new Date().toISOString(),
        config: CONFIG,
        systemInfo: {
            memory: getMemoryUsage(),
            nodeVersion: process.version,
            platform: process.platform
        },
        results: results.tests
    }, null, 2));
    
    console.log('========================================\n');
    console.log(`📄 完整报告已保存至: ${reportPath}\n`);
    console.log('✅ 性能压测完成!\n');
}

// 运行
main().catch(error => {
    console.error('压测执行失败:', error);
    process.exit(1);
});
