#!/usr/bin/env python3
from flask import Flask, request, jsonify
import json
import random
import time

app = Flask(__name__)

MOCK_RESULTS = {
    "AI": [
        {"title": "人工智能 (AI) - 维基百科", "url": "https://zh.wikipedia.org/wiki/人工智能", "body": "人工智能（Artificial Intelligence，简称AI）是计算机科学的一个分支，致力于开发能够执行通常需要人类智能的任务的系统。"},
        {"title": "什么是人工智能？", "url": "https://www.example.com/ai", "body": "人工智能是研究如何让计算机模拟、延伸和扩展人的智能的理论、方法、技术及应用系统。"},
        {"title": "AI 发展趋势 2024", "url": "https://www.example.com/ai-trends", "body": "2024年AI发展趋势包括大语言模型、多模态AI、AI Agent等方向。"}
    ],
    "hello": [
        {"title": "Hello World - 维基百科", "url": "https://zh.wikipedia.org/wiki/Hello_World", "body": "Hello World是一个最著名的计算机程序，通常是学习编程时的第一个示例。"},
        {"title": "打招呼的英文说法", "url": "https://www.example.com/hello", "body": "Hello, Hi, Hey, Good morning 等是常见的打招呼方式。"}
    ]
}

@app.route('/search')
def search():
    query = request.args.get('q', '')
    
    if not query:
        return jsonify({'error': 'No query provided'}), 400
    
    time.sleep(0.5)
    
    query_lower = query.lower()
    for key, results in MOCK_RESULTS.items():
        if key.lower() in query_lower:
            return jsonify({
                'query': query,
                'results': results
            })
    
    return jsonify({
        'query': query,
        'results': [
            {"title": f"关于 {query} 的搜索结果", "url": "https://example.com/search?q=" + query, "body": f"这是 {query} 的模拟搜索结果。由于网络限制，当前使用本地模拟数据。"}
        ]
    })

@app.route('/health')
def health():
    return jsonify({'status': 'ok', 'mode': 'mock'})

if __name__ == '__main__':
    print("Starting Search Server (Mock Mode) on port 8888...")
    app.run(host='0.0.0.0', port=8888, debug=False, threaded=True)
