const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

class DocumentConverter {
  constructor(config = {}) {
    this.maxContentLength = config.maxContentLength || 100000;
    this.logCallback = config.logCallback || console.log;
  }

  log(level, message) {
    this.logCallback(`[${level}] ${message}`);
  }

  async convert(filePath, options = {}) {
    const ext = path.extname(filePath).toLowerCase();
    const buffer = fs.readFileSync(filePath);
    return this.convertBuffer(buffer, ext, options);
  }

  async convertBuffer(buffer, ext, options = {}) {
    const converters = {
      '.pdf': this.convertPDF.bind(this),
      '.docx': this.convertDocx.bind(this),
      '.doc': this.convertDocx.bind(this),
      '.xlsx': this.convertXlsx.bind(this),
      '.xls': this.convertXlsx.bind(this),
      '.pptx': this.convertPptx.bind(this),
      '.ppt': this.convertPptx.bind(this),
      '.txt': this.convertText.bind(this),
      '.md': this.convertText.bind(this),
      '.json': this.convertJSON.bind(this),
      '.csv': this.convertCSV.bind(this),
      '.html': this.convertHTML.bind(this),
      '.zip': this.convertZip.bind(this)
    };

    const converter = converters[ext];
    if (!converter) {
      return { success: false, error: `Unsupported format: ${ext}`, content: '' };
    }

    try {
      const content = await converter(buffer, options);
      const truncated = content.length > this.maxContentLength;
      const finalContent = truncated ? content.substring(0, this.maxContentLength) + '\n...[truncated]' : content;
      
      return {
        success: true,
        content: finalContent,
        truncated,
        originalLength: content.length,
        format: ext
      };
    } catch (error) {
      return { success: false, error: error.message, content: '' };
    }
  }

  async convertPDF(buffer) {
    return new Promise((resolve, reject) => {
      const proc = spawn('/home/maoenping/.miniconda/envs/openwebui/bin/python3', ['-c', `
import sys
try:
    import fitz
    doc = fitz.open(stream=sys.stdin.buffer.read(), filetype='pdf')
    text = ''
    for page in doc:
        text += page.get_text()
    print(text)
except Exception as e:
    print(f'Error: {e}', file=sys.stderr)
    sys.exit(1)
`], { stdio: ['pipe', 'pipe', 'pipe'] });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });
      proc.stdin.write(buffer);
      proc.stdin.end();

      proc.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          resolve(this._extractTextFromPDF(buffer));
        }
      });
    });
  }

  async _extractTextFromPDF(buffer) {
    const text = buffer.toString('utf8');
    const matches = text.match(/\(([^)]+)\)/g) || [];
    return matches.map(m => m.slice(1, -1)).join(' ').substring(0, this.maxContentLength);
  }

  async convertDocx(buffer) {
    return new Promise((resolve, reject) => {
      const proc = spawn('/home/maoenping/.miniconda/envs/openwebui/bin/python3', ['-c', `
import sys
try:
  from docx import Document
    import io
    doc = Document(io.BytesIO(sys.stdin.buffer.read()))
    text = '\\n'.join([p.text for p in doc.paragraphs])
    print(text)
except Exception as e:
    print(f'Error: {e}', file=sys.stderr)
    sys.exit(1)
`], { stdio: ['pipe', 'pipe', 'pipe'] });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });
      proc.stdin.write(buffer);
      proc.stdin.end();

      proc.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          resolve('[DOCX conversion failed - python-docx not installed]');
        }
      });
    });
  }

  async convertXlsx(buffer) {
    return new Promise((resolve, reject) => {
      const proc = spawn('/home/maoenping/.miniconda/envs/openwebui/bin/python3', ['-c', `
import sys
try:
    import openpyxl
    import io
    wb = openpyxl.load_workbook(io.BytesIO(sys.stdin.buffer.read()))
    text = ''
    for sheet in wb.worksheets:
        text += f'\\n## Sheet: {sheet.title}\\n'
        for row in sheet.iter_rows(values_only=True):
            text += ' | '.join([str(c) if c else '' for c in row]) + '\\n'
    print(text)
except Exception as e:
    print(f'Error: {e}', file=sys.stderr)
    sys.exit(1)
`], { stdio: ['pipe', 'pipe', 'pipe'] });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });
      proc.stdin.write(buffer);
      proc.stdin.end();

      proc.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          resolve('[XLSX conversion failed - openpyxl not installed]');
        }
      });
    });
  }

  async convertPptx(buffer) {
    return new Promise((resolve, reject) => {
      const proc = spawn('/home/maoenping/.miniconda/envs/openwebui/bin/python3', ['-c', `
import sys
try:
  from pptx import Presentation
    import io
    prs = Presentation(io.BytesIO(sys.stdin.buffer.read()))
    text = ''
    for i, slide in enumerate(prs.slides):
        text += f'\\n## Slide {i+1}\\n'
        for shape in slide.shapes:
            if hasattr(shape, 'text'):
                text += shape.text + '\\n'
    print(text)
except Exception as e:
    print(f'Error: {e}', file=sys.stderr)
    sys.exit(1)
`], { stdio: ['pipe', 'pipe', 'pipe'] });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });
      proc.stdin.write(buffer);
      proc.stdin.end();

      proc.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          resolve('[PPTX conversion failed - python-pptx not installed]');
        }
      });
    });
  }

  async convertText(buffer) {
    return buffer.toString('utf8');
  }

  async convertJSON(buffer) {
    try {
      const obj = JSON.parse(buffer.toString('utf8'));
      return '```json\n' + JSON.stringify(obj, null, 2) + '\n```';
    } catch (e) {
      return buffer.toString('utf8');
    }
  }

  async convertCSV(buffer) {
    const text = buffer.toString('utf8');
    const lines = text.split('\n');
    let markdown = '| ' + lines[0] + ' |\n';
    markdown += '| ' + lines[0].split(',').map(() => '---').join(' | ') + ' |\n';
    for (let i = 1; i < Math.min(lines.length, 100); i++) {
      if (lines[i].trim()) {
        markdown += '| ' + lines[i] + ' |\n';
      }
    }
    return markdown;
  }

  async convertHTML(buffer) {
    let html = buffer.toString('utf8');
    html = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
    html = html.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
    html = html.replace(/<[^>]+>/g, ' ');
    html = html.replace(/\s+/g, ' ').trim();
    return html;
  }

  async convertZip(buffer) {
    return new Promise((resolve, reject) => {
      const proc = spawn('/home/maoenping/.miniconda/envs/openwebui/bin/python3', ['-c', `
import sys
import zipfile
import io
try:
    zf = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
    text = ''
    for name in zf.namelist()[:20]:
        if not name.endswith('/'):
            text += f'\\n## File: {name}\\n'
            try:
                content = zf.read(name).decode('utf-8', errors='ignore')
                text += content[:5000] + '\\n'
            except:
                text += '[Binary file]\\n'
    print(text)
except Exception as e:
    print(f'Error: {e}', file=sys.stderr)
    sys.exit(1)
`], { stdio: ['pipe', 'pipe', 'pipe'] });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });
      proc.stdin.write(buffer);
      proc.stdin.end();

      proc.on('close', (code) => {
        if (code === 0) {
          resolve(stdout.trim());
        } else {
          resolve('[ZIP extraction failed]');
        }
      });
    });
  }

  getSupportedFormats() {
    return ['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt', '.txt', '.md', '.json', '.csv', '.html', '.zip'];
  }
}

module.exports = { DocumentConverter };
