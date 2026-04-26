const fs = require('fs');
const html = fs.readFileSync('public/index.html', 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const lines = script.split('\n');

let inAsync = false;
let braceCount = 0;
let funcName = '';

for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  
  // 检测async函数
  if (line.includes('async function')) {
    inAsync = true;
    const match = line.match(/function\s+(\w+)/);
    if (match) funcName = match[1];
  }
  
  // 检测async方法
  if (line.includes('async ') && line.includes('(')) {
    inAsync = true;
    const match = line.match(/(\w+)\s*\(/);
    if (match) funcName = match[1];
  }
  
  // 检测普通函数
  if (line.match(/^function\s+\w+/) && line.indexOf('async') === -1) {
    inAsync = false;
    funcName = '';
  }
  
  // 括号计数
  braceCount += (line.match(/{/g) || []).length;
  braceCount -= (line.match(/}/g) || []).length;
  
  if (braceCount <= 0 && inAsync && line.trim().startsWith('}')) {
    inAsync = false;
    funcName = '';
  }
  
  // 检测await
  if (line.includes('await ') && inAsync === false) {
    console.log('Line', i+1, '- NOT in async, func:', funcName);
    console.log('  ', line.substring(0,70));
  }
}
