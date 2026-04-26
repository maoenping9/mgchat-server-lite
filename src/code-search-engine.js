const fs = require('fs');
const path = require('path');

class CodeSearchEngine {
  constructor(options = {}) {
    this.rootPath = options.rootPath || process.cwd();
    this.indexPath = options.indexPath || path.join(this.rootPath, '.code-index');
    this.maxFileSize = options.maxFileSize || 1024 * 1024;
    this.maxResults = options.maxResults || 50;
    this.fileIndex = new Map();
    this.contentIndex = new Map();
    this.symbolIndex = new Map();
    this.initialized = false;
    this.supportedExtensions = [
      '.js', '.ts', '.jsx', '.tsx', '.py', '.java', '.go', '.rs',
      '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.swift',
      '.kt', '.scala', '.json', '.yaml', '.yml', '.md', '.txt',
      '.sh', '.bash', '.zsh', '.ps1', '.sql', '.html', '.css', '.scss'
    ];
    this.ignorePatterns = [
      'node_modules', '.git', 'dist', 'build', '__pycache__',
      '.venv', 'venv', 'env', '.env', 'coverage', '.next', '.nuxt',
      'target', 'vendor', 'Pods', '.gradle', 'out', 'bin', 'obj'
    ];
  }

  async init() {
    if (this.initialized) return this;
    
    if (!fs.existsSync(this.indexPath)) {
      fs.mkdirSync(this.indexPath, { recursive: true });
    }
    
    await this.loadIndex();
    this.initialized = true;
    return this;
  }

  async loadIndex() {
    const indexFile = path.join(this.indexPath, 'index.json');
    if (fs.existsSync(indexFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
        this.fileIndex = new Map(Object.entries(data.files || {}));
        this.contentIndex = new Map(Object.entries(data.content || {}));
        this.symbolIndex = new Map(Object.entries(data.symbols || {}));
        console.log(`[CodeSearch] 加载索引: ${this.fileIndex.size} 文件`);
      } catch (e) {
        console.warn(`[CodeSearch] 加载索引失败: ${e.message}`);
      }
    }
  }

  saveIndex() {
    const indexFile = path.join(this.indexPath, 'index.json');
    const data = {
      files: Object.fromEntries(this.fileIndex),
      content: Object.fromEntries(this.contentIndex),
      symbols: Object.fromEntries(this.symbolIndex),
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(indexFile, JSON.stringify(data, null, 2));
  }

  async indexCodebase(rootPath = this.rootPath, options = {}) {
    const startTime = Date.now();
    let indexedCount = 0;
    let skippedCount = 0;

    const walk = (dir) => {
      const files = fs.readdirSync(dir, { withFileTypes: true });
      for (const file of files) {
        const fullPath = path.join(dir, file.name);
        
        if (file.isDirectory()) {
          if (this.ignorePatterns.some(p => file.name.includes(p) || file.name === p)) {
            skippedCount++;
            continue;
          }
          walk(fullPath);
        } else if (file.isFile()) {
          const ext = path.extname(file.name);
          if (!this.supportedExtensions.includes(ext)) {
            skippedCount++;
            continue;
          }
          
          try {
            const stat = fs.statSync(fullPath);
            if (stat.size > this.maxFileSize) {
              skippedCount++;
              continue;
            }
            
            const content = fs.readFileSync(fullPath, 'utf8');
            const relativePath = path.relative(rootPath, fullPath);
            
            this.fileIndex.set(relativePath, {
              path: relativePath,
              fullPath,
              ext,
              size: stat.size,
              mtime: stat.mtimeMs,
              lines: content.split('\n').length
            });
            
            this._indexContent(relativePath, content);
            this._indexSymbols(relativePath, content, ext);
            indexedCount++;
          } catch (e) {
            skippedCount++;
          }
        }
      }
    };

    walk(rootPath);
    this.saveIndex();
    
    const duration = Date.now() - startTime;
    console.log(`[CodeSearch] 索引完成: ${indexedCount} 文件, ${skippedCount} 跳过, 耗时 ${duration}ms`);
    
    return { indexedCount, skippedCount, duration };
  }

  _indexContent(filePath, content) {
    const lines = content.split('\n');
    const lineIndex = {};
    
    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed && trimmed.length > 2) {
        const words = trimmed.split(/\s+/).filter(w => w.length > 2);
        words.forEach(word => {
          const key = word.toLowerCase();
          if (!lineIndex[key]) lineIndex[key] = [];
          if (!lineIndex[key].includes(i + 1)) {
            lineIndex[key].push(i + 1);
          }
        });
      }
    });
    
    this.contentIndex.set(filePath, {
      lineCount: lines.length,
      lineIndex,
      indexedAt: Date.now()
    });
  }

  _indexSymbols(filePath, content, ext) {
    const symbols = [];
    const patterns = {
      function: /(?:function\s+(\w+)|(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?\(|def\s+(\w+)\s*\(|func\s+(\w+)\s*\()/g,
      class: /(?:class\s+(\w+)|interface\s+(\w+)|type\s+(\w+))/g,
      variable: /(?:const|let|var)\s+(\w+)\s*=/g,
      import: /(?:import\s+.*?from\s+['"](.+?)['"]|require\s*\(\s*['"](.+?)['"]\s*\))/g,
      export: /export\s+(?:default\s+)?(?:function\s+)?(\w+)/g
    };

    for (const [type, pattern] of Object.entries(patterns)) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const name = match[1] || match[2] || match[3] || match[4];
        if (name) {
          const lineNum = content.substring(0, match.index).split('\n').length;
          symbols.push({
            type,
            name,
            line: lineNum,
            context: content.split('\n')[lineNum - 1]?.trim().substring(0, 100)
          });
        }
      }
    }

    if (symbols.length > 0) {
      this.symbolIndex.set(filePath, symbols);
    }
  }

  async search(query, options = {}) {
    const {
      scope = null,
      filePattern = null,
      caseSensitive = false,
      regex = false,
      contextLines = 3,
      maxResults = this.maxResults
    } = options;

    const results = [];
    const queryLower = caseSensitive ? query : query.toLowerCase();
    let searchPattern;
    
    try {
      searchPattern = regex ? new RegExp(query, caseSensitive ? 'g' : 'gi') : null;
    } catch (e) {
      return { error: `Invalid regex: ${e.message}`, results: [] };
    }

    for (const [filePath, fileInfo] of this.fileIndex) {
      if (scope && !filePath.startsWith(scope)) continue;
      if (filePattern && !filePath.match(new RegExp(filePattern))) continue;
      
      const fullPath = fileInfo.fullPath;
      if (!fs.existsSync(fullPath)) continue;
      
      try {
        const content = fs.readFileSync(fullPath, 'utf8');
        const lines = content.split('\n');
        const matches = [];

        lines.forEach((line, i) => {
          const lineContent = caseSensitive ? line : line.toLowerCase();
          let matched = false;
          
          if (searchPattern) {
            matched = searchPattern.test(line);
            searchPattern.lastIndex = 0;
          } else {
            matched = lineContent.includes(queryLower);
          }
          
          if (matched) {
            const startLine = Math.max(0, i - contextLines);
            const endLine = Math.min(lines.length - 1, i + contextLines);
            matches.push({
              line: i + 1,
              content: line.trim(),
              context: lines.slice(startLine, endLine + 1).map((l, j) => ({
                line: startLine + j + 1,
                content: l,
                isMatch: startLine + j === i
              }))
            });
          }
        });

        if (matches.length > 0) {
          results.push({
            file: filePath,
            ext: fileInfo.ext,
            matches: matches.slice(0, 10),
            matchCount: matches.length,
            score: matches.length
          });
        }
      } catch (e) {
        // skip unreadable files
      }
    }

    results.sort((a, b) => b.score - a.score);
    
    return {
      query,
      results: results.slice(0, maxResults),
      total: results.length,
      indexed: this.fileIndex.size
    };
  }

  async semanticSearch(query, options = {}) {
    const keywords = this._extractKeywords(query);
    const results = [];

    for (const [filePath, contentInfo] of this.contentIndex) {
      let score = 0;
      const matchedKeywords = [];
      
      for (const keyword of keywords) {
        const key = keyword.toLowerCase();
        if (contentInfo.lineIndex[key]) {
          score += contentInfo.lineIndex[key].length;
          matchedKeywords.push(keyword);
        }
      }

      if (score > 0) {
        const fileInfo = this.fileIndex.get(filePath);
        const symbols = this.symbolIndex.get(filePath) || [];
        
        results.push({
          file: filePath,
          ext: fileInfo?.ext,
          lines: contentInfo.lineCount,
          score,
          matchedKeywords,
          symbols: symbols.slice(0, 5),
          relevance: score / (contentInfo.lineCount || 1)
        });
      }
    }

    results.sort((a, b) => b.relevance - a.relevance);
    
    return {
      query,
      keywords,
      results: results.slice(0, options.maxResults || this.maxResults),
      total: results.length
    };
  }

  _extractKeywords(query) {
    const stopWords = new Set(['the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 
      'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should',
      'may', 'might', 'must', 'shall', 'can', 'need', 'dare', 'ought', 'used', 'to', 'of',
      'in', 'for', 'on', 'with', 'at', 'by', 'from', 'as', 'into', 'through', 'during',
      'before', 'after', 'above', 'below', 'between', 'under', 'again', 'further', 'then',
      'once', 'here', 'there', 'when', 'where', 'why', 'how', 'all', 'each', 'few', 'more',
      'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so',
      'than', 'too', 'very', 'just', 'and', 'but', 'if', 'or', 'because', 'until', 'while',
      '这', '那', '是', '有', '的', '了', '在', '和', '与', '或', '不', '就', '也', '都'
    ]);

    return query
      .toLowerCase()
      .replace(/[^\w\u4e00-\u9fa5\s]/g, ' ')
      .split(/\s+/)
      .filter(word => word.length > 1 && !stopWords.has(word));
  }

  async getFileContext(filePath, lineRange = null) {
    const fileInfo = this.fileIndex.get(filePath);
    if (!fileInfo || !fs.existsSync(fileInfo.fullPath)) {
      return { error: 'File not found in index', path: filePath };
    }

    const content = fs.readFileSync(fileInfo.fullPath, 'utf8');
    const lines = content.split('\n');
    
    let startLine = 1;
    let endLine = lines.length;
    
    if (lineRange) {
      if (typeof lineRange === 'number') {
        startLine = Math.max(1, lineRange - 10);
        endLine = Math.min(lines.length, lineRange + 10);
      } else if (Array.isArray(lineRange)) {
        startLine = Math.max(1, lineRange[0]);
        endLine = Math.min(lines.length, lineRange[1] || lineRange[0] + 20);
      }
    }

    const symbols = this.symbolIndex.get(filePath) || [];
    const relevantSymbols = symbols.filter(s => s.line >= startLine && s.line <= endLine);

    return {
      path: filePath,
      ext: fileInfo.ext,
      totalLines: lines.length,
      range: { start: startLine, end: endLine },
      content: lines.slice(startLine - 1, endLine).map((line, i) => ({
        line: startLine + i,
        content: line
      })),
      symbols: relevantSymbols,
      allSymbols: symbols
    };
  }

  async findReferences(symbol, options = {}) {
    const results = [];
    
    for (const [filePath, symbols] of this.symbolIndex) {
      const matches = symbols.filter(s => 
        s.name === symbol || s.name.includes(symbol)
      );
      
      if (matches.length > 0) {
        results.push({
          file: filePath,
          matches
        });
      }
    }

    const contentResults = await this.search(`\\b${symbol}\\b`, { regex: true });
    
    return {
      symbol,
      symbolResults: results,
      contentResults: contentResults.results?.slice(0, 10) || [],
      total: results.length + (contentResults.results?.length || 0)
    };
  }

  async getStructure(filePath) {
    const symbols = this.symbolIndex.get(filePath);
    if (!symbols) {
      return { error: 'No symbols found for file', path: filePath };
    }

    const structure = {
      imports: symbols.filter(s => s.type === 'import'),
      exports: symbols.filter(s => s.type === 'export'),
      classes: symbols.filter(s => s.type === 'class'),
      functions: symbols.filter(s => s.type === 'function'),
      variables: symbols.filter(s => s.type === 'variable')
    };

    return {
      path: filePath,
      structure,
      summary: {
        imports: structure.imports.length,
        exports: structure.exports.length,
        classes: structure.classes.length,
        functions: structure.functions.length,
        variables: structure.variables.length
      }
    };
  }

  getStats() {
    return {
      files: this.fileIndex.size,
      contentIndexed: this.contentIndex.size,
      symbolsIndexed: this.symbolIndex.size,
      supportedExtensions: this.supportedExtensions.length,
      ignorePatterns: this.ignorePatterns.length
    };
  }

  async incrementalIndex(filePath) {
    const ext = path.extname(filePath);
    if (!this.supportedExtensions.includes(ext)) {
      return { skipped: true, reason: 'Unsupported extension' };
    }

    try {
      const stat = fs.statSync(filePath);
      const content = fs.readFileSync(filePath, 'utf8');
      const relativePath = path.relative(this.rootPath, filePath);
      
      const existingInfo = this.fileIndex.get(relativePath);
      if (existingInfo && existingInfo.mtime >= stat.mtimeMs) {
        return { skipped: true, reason: 'Already up to date' };
      }
      
      this.fileIndex.set(relativePath, {
        path: relativePath,
        fullPath: filePath,
        ext,
        size: stat.size,
        mtime: stat.mtimeMs,
        lines: content.split('\n').length
      });
      
      this._indexContent(relativePath, content);
      this._indexSymbols(relativePath, content, ext);
      this.saveIndex();
      
      return { indexed: true, path: relativePath };
    } catch (e) {
      return { error: e.message };
    }
  }

  clearIndex() {
    this.fileIndex.clear();
    this.contentIndex.clear();
    this.symbolIndex.clear();
    
    if (fs.existsSync(this.indexPath)) {
      fs.rmSync(this.indexPath, { recursive: true });
      fs.mkdirSync(this.indexPath, { recursive: true });
    }
    
    console.log('[CodeSearch] 索引已清空');
  }
}

module.exports = { CodeSearchEngine };
