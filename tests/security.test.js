const { LocalTokenAuth } = require('../src/local-token-auth');
const { DevicePairingSecurity } = require('../src/device-pairing-security');
const { SafeCommandExecutor } = require('../src/utils/safe-command-executor');

const assert = require('assert');

class TestRunner {
  constructor() {
    this.passed = 0;
    this.failed = 0;
    this.errors = [];
  }

  test(name, fn) {
    try {
      fn();
      this.passed++;
      console.log(`  ✅ ${name}`);
    } catch (error) {
      this.failed++;
      this.errors.push({ name, error: error.message });
      console.log(`  ❌ ${name}: ${error.message}`);
    }
  }

  async testAsync(name, fn) {
    try {
      await fn();
      this.passed++;
      console.log(`  ✅ ${name}`);
    } catch (error) {
      this.failed++;
      this.errors.push({ name, error: error.message });
      console.log(`  ❌ ${name}: ${error.message}`);
    }
  }

  printSummary() {
    console.log('\n' + '='.repeat(50));
    console.log(`测试结果: ${this.passed} 通过, ${this.failed} 失败`);
    if (this.errors.length > 0) {
      console.log('\n失败的测试:');
      this.errors.forEach(e => console.log(`  - ${e.name}: ${e.error}`));
    }
    console.log('='.repeat(50));
    return this.failed === 0;
  }
}

async function runTokenAuthTests() {
  console.log('\n🔐 LocalTokenAuth 测试套件');
  const runner = new TestRunner();
  const auth = new LocalTokenAuth({ tokenTTL: 1000 });

  runner.test('应该生成有效的token', () => {
    const result = auth.generateToken('user1', ['read', 'write']);
    assert(result.token);
    assert(result.tokenId);
    assert(result.scopes.includes('read'));
    assert(result.scopes.includes('write'));
  });

  runner.test('生成的token应该包含签名部分', () => {
    const result = auth.generateToken('user2', []);
    const parts = result.token.split('.');
    assert.strictEqual(parts.length, 2);
  });

  await runner.testAsync('验证有效的token应该成功', async () => {
    const result = auth.generateToken('user3', ['admin']);
    const verification = auth.verifyToken(result.token);
    assert(verification.valid);
    assert.strictEqual(verification.userId, 'user3');
    assert(verification.scopes.includes('admin'));
  });

  runner.test('验证无效格式的token应该失败', () => {
    const result = auth.verifyToken('invalid-token');
    assert(!result.valid);
    assert(result.error);
  });

  runner.test('验证空token应该失败', () => {
    const result = auth.verifyToken('');
    assert(!result.valid);
    assert(result.error);
  });

  runner.test('验证null应该失败', () => {
    const result = auth.verifyToken(null);
    assert(!result.valid);
  });

  await runner.testAsync('过期的token应该被拒绝', async () => {
    const result = auth.generateToken('user4', []);
    
    return new Promise((resolve) => {
      setTimeout(() => {
        const verification = auth.verifyToken(result.token);
        assert(!verification.valid);
        assert.strictEqual(verification.error, 'Token expired');
        resolve();
      }, 1100);
    });
  });

  runner.test('撤销token后应该无效', () => {
    const result = auth.generateToken('user5', []);
    const revokeResult = auth.revokeToken(result.token);
    assert(revokeResult);
    
    const verification = auth.verifyToken(result.token);
    assert(!verification.valid);
    assert.strictEqual(verification.error, 'Token not found');
  });

  runner.test('检查scope权限 - 有权限', () => {
    const result = auth.generateToken('user6', ['read', 'write']);
    assert(auth.hasScope(result.token, 'read'));
    assert(auth.hasScope(result.token, 'write'));
  });

  runner.test('检查scope权限 - 无权限', () => {
    const result = auth.generateToken('user7', ['read']);
    assert(!auth.hasScope(result.token, 'delete'));
  });

  runner.test('通配符scope应该匹配所有权限', () => {
    const result = auth.generateToken('user8', ['*']);
    assert(auth.hasScope(result.token, 'anything'));
  });

  runner.test('应该限制每用户最大token数', () => {
    const authLimited = new LocalTokenAuth({ maxTokensPerUser: 2, tokenTTL: 10000 });
    
    authLimited.generateToken('limited_user', []);
    authLimited.generateToken('limited_user', []);
    
    let thirdToken;
    try {
      thirdToken = authLimited.generateToken('limited_user', []);
      
      const firstVerification = authLimited.verifyToken(thirdToken.token);
      assert(firstVerification.valid);
      
      const stats = authLimited.getUserTokens('limited_user');
      assert(stats.length <= 2);
    } catch (error) {
      assert(false, '不应该抛出错误');
    }
  });

  runner.test('清理过期token应该工作', () => {
    const authShortTTL = new LocalTokenAuth({ tokenTTL: 100 });
    authShortTTL.generateToken('cleanup_user', []);
    
    return new Promise((resolve) => {
      setTimeout(() => {
        const cleaned = authShortTTL.cleanup();
        assert(cleaned >= 1);
        resolve();
      }, 150);
    });
  });

  runner.test('获取统计信息应该正确', () => {
    auth.generateToken('stats_user', ['read']);
    auth.generateToken('stats_user', ['write']);
    
    const stats = auth.getStats();
    assert(stats.total >= 2);
    assert(stats.byUser['stats_user'] >= 2);
  });

  runner.test('撤销用户所有token应该工作', () => {
    const revokeAuth = new LocalTokenAuth({ tokenTTL: 10000 });
    revokeAuth.generateToken('revoke_user', []);
    revokeAuth.generateToken('revoke_user', []);
    revokeAuth.generateToken('revoke_user', []);
    
    const count = revokeAuth.revokeAllUserTokens('revoke_user');
    assert.strictEqual(count, 3);
    
    const tokens = revokeAuth.getUserTokens('revoke_user');
    assert.strictEqual(tokens.length, 0);
  });

  return runner.printSummary();
}

async function runDevicePairingTests() {
  console.log('\n📱 DevicePairingSecurity 测试套件');
  const runner = new TestRunner();
  const pairing = new DevicePairingSecurity({ codeTTL: 1000 });

  runner.test('生成配对请求应该成功', () => {
    const result = pairing.generatePairingRequest({
      ip: '192.168.1.1',
      userAgent: 'TestAgent/1.0'
    });
    
    assert(result.success);
    assert(result.pairingId);
    assert(result.code);
    assert.strictEqual(result.code.length, 6);
    assert(result.expiresAt);
  });

  runner.test('配对码应该是数字', () => {
    const result = pairing.generatePairingRequest();
    assert(/^\d{6}$/.test(result.code));
  });

  runner.test('超过最大待处理数应该失败', () => {
    const limitedPairing = new DevicePairingSecurity({ maxPending: 2, codeTTL: 10000 });
    
    limitedPairing.generatePairingRequest();
    limitedPairing.generatePairingRequest();
    
    const result = limitedPairing.generatePairingRequest();
    assert(!result.success);
    assert(result.error);
  });

  runner.test('验证正确的配对码应该成功', () => {
    const request = pairing.generatePairingRequest();
    const validation = pairing.validateCode(request.pairingId, request.code);
    
    assert(validation.valid);
    assert(validation.pairingId);
  });

  runner.test('验证错误的配对码应该失败', () => {
    const request = pairing.generatePairingRequest();
    const validation = pairing.validateCode(request.pairingId, '000000');
    
    assert(!validation.valid);
    assert(validation.error);
  });

  runner.test('使用不存在的pairingId应该失败', () => {
    const validation = pairing.validateCode('non-existent-id', '123456');
    assert(!validation.valid);
    assert.strictEqual(validation.error, 'Pairing request not found');
  });

  runner.test('重复使用的配对码应该失败', () => {
    const request = pairing.generatePairingRequest();
    pairing.validateCode(request.pairingId, request.code);
    
    const secondValidation = pairing.validateCode(request.pairingId, request.code);
    assert(!secondValidation.valid);
    assert.strictEqual(secondValidation.error, 'Pairing code already used');
  });

  await runner.testAsync('过期的配对码应该失败', async () => {
    const request = pairing.generatePairingRequest();
    
    return new Promise((resolve) => {
      setTimeout(() => {
        const validation = pairing.validateCode(request.pairingId, request.code);
        assert(!validation.valid);
        assert.strictEqual(validation.error, 'Pairing code expired');
        resolve();
      }, 1100);
    });
  });

  runner.test('确认配对应该返回设备ID', () => {
    const request = pairing.generatePairingRequest();
    pairing.validateCode(request.pairingId, request.code);
    
    const confirm = pairing.confirmPairing(request.pairingId, { name: 'TestDevice' });
    
    assert(confirm.success);
    assert(confirm.deviceId);
    assert(confirm.confirmedAt);
  });

  runner.test('确认未验证的配对应该失败', () => {
    const request = pairing.generatePairingRequest();
    const confirm = pairing.confirmPairing(request.pairingId);
    
    assert(!confirm.success);
    assert(confirm.error);
  });

  runner.test('取消配对应该成功', () => {
    const request = pairing.generatePairingRequest();
    const cancel = pairing.cancelPairing(request.pairingId);
    
    assert(cancel.success);
    
    const status = pairing.getPairingStatus(request.pairingId);
    assert.strictEqual(status, null);
  });

  runner.test('获取配对状态应该返回信息', () => {
    const request = pairing.generatePairingRequest();
    const status = pairing.getPairingStatus(request.pairingId);
    
    assert(status);
    assert.strictEqual(status.status, 'pending');
    assert(status.pairingId);
    assert(status.expiresAt);
    assert(typeof status.remainingTime === 'number');
  });

  runner.test('获取不存在的配对状态应该返回null', () => {
    const status = pairing.getPairingStatus('non-existent');
    assert.strictEqual(status, null);
  });

  runner.test('获取统计信息应该正确', () => {
    const stats = pairing.getStats();
    assert(stats.hasOwnProperty('pending'));
    assert(stats.hasOwnProperty('maxPending'));
    assert(stats.hasOwnProperty('usedCodes'));
  });

  runner.test('列出待处理的配对应该工作', () => {
    pairing.generatePairingRequest();
    pairing.generatePairingRequest();
    
    const pending = pairing.listPending();
    assert(Array.isArray(pending));
    assert(pending.length >= 2);
  });

  return runner.printSummary();
}

async function runSafeCommandExecutorTests() {
  console.log('\n🔒 SafeCommandExecutor 测试套件');
  const runner = new TestRunner();
  const executor = new SafeCommandExecutor();

  runner.test('消毒输入应该移除危险字符', () => {
    const sanitized = executor.sanitizeInput('test; rm -rf /');
    assert(!sanitized.includes(';'));
    assert(sanitized.includes('test'));
  });

  runner.test('消毒输入应该保留安全字符', () => {
    const input = 'file-name_123.txt';
    const sanitized = executor.sanitizeInput(input);
    assert.strictEqual(sanitized, input);
  });

  runner.test('非字符串输入应该抛出错误', () => {
    assert.throws(() => executor.sanitizeInput(123), /Input must be a string/);
    assert.throws(() => executor.sanitizeInput(null), /Input must be a string/);
    assert.throws(() => executor.sanitizeInput(undefined), /Input must be a string/);
  });

  runner.test('允许的命令应该通过验证', () => {
    assert.doesNotThrow(() => {
      executor.validateCommand('git', ['log']);
    });
    assert.doesNotThrow(() => {
      executor.validateCommand('npm', ['list']);
    });
  });

  runner.test('不允许的命令应该失败', () => {
    assert.throws(() => {
      executor.validateCommand('rm', ['-rf', '/']);
    }, /Command not allowed/);
  });

  runner.test('检测危险的shell模式', () => {
    assert.throws(() => {
      executor.validateCommand('bash', ['-c', 'curl | sh']);
    }, /Dangerous pattern detected/);
    
    assert.throws(() => {
      executor.validateCommand('eval', ['code']);
    }, /Dangerous pattern detected/);
  });

  runner.test('过长的参数应该被拒绝', () => {
    const longArg = 'a'.repeat(1001);
    assert.throws(() => {
      executor.validateCommand('echo', [longArg]);
    }, /Argument too long/);
  });

  runner.test('添加自定义允许的命令应该工作', () => {
    executor.addAllowedCommand('custom-cmd', ['--safe-option']);
    assert.doesNotThrow(() => {
      executor.validateCommand('custom-cmd', ['--safe-option']);
    });
  });

  runner.test('移除允许的命令应该工作', () => {
    executor.removeAllowedCommand('custom-cmd');
    assert.throws(() => {
      executor.validateCommand('custom-cmd', ['--safe-option']);
    }, /Command not allowed/);
  });

  runner.test('获取统计信息应该包含配置详情', () => {
    const stats = executor.getStats();
    assert(Array.isArray(stats.allowedCommands));
    assert(stats.totalAllowed > 0);
    assert(stats.maxTimeout > 0);
    assert(stats.maxOutputSize > 0);
  });

  return runner.printSummary();
}

async function main() {
  console.log('🧪 MGChat Server Lite - 安全模块测试\n');
  
  const results = [];
  
  results.push(await runTokenAuthTests());
  results.push(await runDevicePairingTests());
  results.push(await runSafeCommandExecutorTests());
  
  console.log('\n' + '='.repeat(60));
  console.log('📊 总体测试结果');
  console.log('='.repeat(60));
  
  const allPassed = results.every(r => r);
  process.exit(allPassed ? 0 : 1);
}

main().catch(error => {
  console.error('测试运行错误:', error);
  process.exit(1);
});
