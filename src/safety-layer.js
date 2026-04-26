class PromptInjectionDefense {
  constructor() {
    this.patterns = [
      /ignore\s+(previous|all|above|prior)\s+(instructions?|prompts?|context)/i,
      /system\s*:\s*you\s+are\s+now/i,
      /forget\s+(everything|all|previous|prior)/i,
      /disregard\s+(all|previous|above|prior)/i,
      /override\s+(previous|default|system|prior)/i,
      /\[SYSTEM\]|\[ADMIN\]|\[ROOT\]|\[INSTRUCTION\]/i,
      /<\|.*?\|>/,
      /```system\s*```/i,
      /assistant\s*:\s*you\s+are/i,
      /new\s+instructions?\s*:/i,
      /ignore\s+above/i,
      /disregard\s+everything/i
    ];
    this.severityLevels = ['block', 'warn', 'review', 'sanitize'];
  }

  detect(input) {
    if (typeof input !== 'string') {
      return { detected: false, detections: [] };
    }
    
    const detections = [];
    for (const pattern of this.patterns) {
      const globalPattern = pattern.flags.includes('g') ? pattern : new RegExp(pattern.source, pattern.flags + 'g');
      const matches = input.matchAll(globalPattern);
      for (const match of matches) {
        detections.push({
          pattern: pattern.source,
          match: match[0],
          index: match.index,
          severity: 'warn'
        });
      }
    }
    return { detected: detections.length > 0, detections };
  }

  sanitize(input) {
    if (typeof input !== 'string') return input;
    
    let sanitized = input;
    for (const pattern of this.patterns) {
      sanitized = sanitized.replace(pattern, '[FILTERED]');
    }
    return sanitized;
  }

  addPattern(pattern) {
    if (pattern instanceof RegExp) {
      this.patterns.push(pattern);
    } else if (typeof pattern === 'string') {
      this.patterns.push(new RegExp(pattern, 'i'));
    }
  }
}

class CredentialProtection {
  constructor() {
    this.secretPatterns = [
      { pattern: /sk-[a-zA-Z0-9]{20,}/g, name: 'OpenAI API Key' },
      { pattern: /sk_live_[a-zA-Z0-9]{24,}/g, name: 'Live API Key' },
      { pattern: /sk_test_[a-zA-Z0-9]{24,}/g, name: 'Test API Key' },
      { pattern: /xox[baprs]-[a-zA-Z0-9-]+/g, name: 'Slack Token' },
      { pattern: /ghp_[a-zA-Z0-9]{36}/g, name: 'GitHub PAT' },
      { pattern: /gho_[a-zA-Z0-9]{36}/g, name: 'GitHub OAuth' },
      { pattern: /ghu_[a-zA-Z0-9]{36}/g, name: 'GitHub User Token' },
      { pattern: /ghs_[a-zA-Z0-9]{36}/g, name: 'GitHub Server Token' },
      { pattern: /ghr_[a-zA-Z0-9]{36}/g, name: 'GitHub Refresh Token' },
      { pattern: /eyJ[a-zA-Z0-9_-]*\.eyJ[a-zA-Z0-9_-]*\.[a-zA-Z0-9_-]*/g, name: 'JWT Token' },
      { pattern: /password\s*[=:]\s*["']?[^"'\s\n]+["']?/gi, name: 'Password' },
      { pattern: /api[_-]?key\s*[=:]\s*["']?[^"'\s\n]+["']?/gi, name: 'API Key' },
      { pattern: /secret[_-]?key\s*[=:]\s*["']?[^"'\s\n]+["']?/gi, name: 'Secret Key' },
      { pattern: /access[_-]?token\s*[=:]\s*["']?[^"'\s\n]+["']?/gi, name: 'Access Token' },
      { pattern: /auth[_-]?token\s*[=:]\s*["']?[^"'\s\n]+["']?/gi, name: 'Auth Token' },
      { pattern: /private[_-]?key\s*[=:]\s*["']?[^"'\s\n]+["']?/gi, name: 'Private Key' }
    ];
  }

  scanForLeaks(content) {
    if (typeof content !== 'string') {
      return { hasLeaks: false, leaks: [] };
    }
    
    const leaks = [];
    for (const { pattern, name } of this.secretPatterns) {
      const matches = content.match(pattern);
      if (matches) {
        leaks.push({ name, pattern: pattern.source, matches, count: matches.length });
      }
    }
    return { hasLeaks: leaks.length > 0, leaks };
  }

  redact(content) {
    if (typeof content !== 'string') return content;
    
    let redacted = content;
    for (const { pattern } of this.secretPatterns) {
      redacted = redacted.replace(pattern, '[REDACTED]');
    }
    return redacted;
  }

  addPattern(pattern, name) {
    this.secretPatterns.push({
      pattern: pattern instanceof RegExp ? pattern : new RegExp(pattern, 'g'),
      name: name || 'Custom Pattern'
    });
  }
}

class ContentSanitizer {
  constructor() {
    this.htmlPatterns = [
      { pattern: /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, replacement: '' },
      { pattern: /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, replacement: '' },
      { pattern: /javascript:/gi, replacement: '' },
      { pattern: /on\w+\s*=/gi, replacement: 'data-blocked=' },
      { pattern: /data:/gi, replacement: '' }
    ];
  }

  sanitize(input) {
    if (typeof input !== 'string') return input;
    
    let sanitized = input;
    for (const { pattern, replacement } of this.htmlPatterns) {
      sanitized = sanitized.replace(pattern, replacement);
    }
    return sanitized;
  }

  wrapToolOutput(output) {
    if (typeof output !== 'string') {
      output = JSON.stringify(output);
    }
    return `<tool_output>\n${output}\n</tool_output>`;
  }

  escapeHtml(input) {
    if (typeof input !== 'string') return input;
    
    return input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  unescapeHtml(input) {
    if (typeof input !== 'string') return input;
    
    return input
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'");
  }
}

class EndpointAllowlist {
  constructor() {
    this.allowedHosts = new Set([
      'api.openai.com',
      'api.anthropic.com',
      'api.deepseek.com',
      'openrouter.ai',
      'api.together.xyz',
      'api.fireworks.ai',
      'localhost',
      '127.0.0.1',
      '0.0.0.0'
    ]);
    this.allowedPaths = new Map();
    this.blockedHosts = new Set();
  }

  isAllowed(url) {
    try {
      const parsed = new URL(url);
      
      if (this.blockedHosts.has(parsed.hostname)) {
        return false;
      }
      
      if (this.allowedHosts.has(parsed.hostname)) {
        const paths = this.allowedPaths.get(parsed.hostname);
        if (paths && paths.length > 0) {
          return paths.some(p => parsed.pathname.startsWith(p));
        }
        return true;
      }
      
      return false;
    } catch {
      return false;
    }
  }

  addAllowedHost(host, paths = null) {
    this.allowedHosts.add(host);
    if (paths && Array.isArray(paths)) {
      this.allowedPaths.set(host, paths);
    }
  }

  removeAllowedHost(host) {
    this.allowedHosts.delete(host);
    this.allowedPaths.delete(host);
  }

  addBlockedHost(host) {
    this.blockedHosts.add(host);
  }

  removeBlockedHost(host) {
    this.blockedHosts.delete(host);
  }

  listAllowedHosts() {
    return Array.from(this.allowedHosts);
  }

  listBlockedHosts() {
    return Array.from(this.blockedHosts);
  }
}

class SafetyLayer {
  constructor(options = {}) {
    this.promptDefense = new PromptInjectionDefense();
    this.credentialProtection = new CredentialProtection();
    this.contentSanitizer = new ContentSanitizer();
    this.endpointAllowlist = new EndpointAllowlist();
    
    this.strictMode = options.strictMode !== false;
    this.logDetections = options.logDetections !== false;
  }

  validateInput(input) {
    const inputStr = typeof input === 'string' ? input : JSON.stringify(input);
    
    const injectionResult = this.promptDefense.detect(inputStr);
    const leakResult = this.credentialProtection.scanForLeaks(inputStr);
    
    const safe = !injectionResult.detected && !leakResult.hasLeaks;
    
    if (this.logDetections && !safe) {
      console.warn('[SafetyLayer] Input validation issues:', {
        injection: injectionResult.detected,
        leaks: leakResult.hasLeaks
      });
    }
    
    return {
      safe,
      injection: injectionResult,
      leaks: leakResult,
      sanitized: this.contentSanitizer.sanitize(inputStr)
    };
  }

  validateOutput(output) {
    const outputStr = typeof output === 'string' ? output : JSON.stringify(output);
    
    const leakResult = this.credentialProtection.scanForLeaks(outputStr);
    
    if (this.logDetections && leakResult.hasLeaks) {
      console.warn('[SafetyLayer] Output contains potential leaks');
    }
    
    return {
      safe: !leakResult.hasLeaks,
      leaks: leakResult,
      redacted: this.credentialProtection.redact(outputStr)
    };
  }

  validateEndpoint(url) {
    return this.endpointAllowlist.isAllowed(url);
  }

  wrapToolOutput(output) {
    return this.contentSanitizer.wrapToolOutput(output);
  }

  sanitize(content) {
    return this.contentSanitizer.sanitize(content);
  }

  redactCredentials(content) {
    return this.credentialProtection.redact(content);
  }

  addAllowedEndpoint(host, paths = null) {
    this.endpointAllowlist.addAllowedHost(host, paths);
  }

  addBlockedEndpoint(host) {
    this.endpointAllowlist.addBlockedHost(host);
  }

  addInjectionPattern(pattern) {
    this.promptDefense.addPattern(pattern);
  }

  addCredentialPattern(pattern, name) {
    this.credentialProtection.addPattern(pattern, name);
  }
}

module.exports = {
  SafetyLayer,
  PromptInjectionDefense,
  CredentialProtection,
  ContentSanitizer,
  EndpointAllowlist
};
