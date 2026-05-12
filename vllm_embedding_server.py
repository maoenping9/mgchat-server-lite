#!/usr/bin/env python3
import os
import argparse
from vllm import LLM, SamplingParams

MODEL_NAME = "/mnt/workdata/model/Qwen3-8B"

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=9997)
parser.add_argument("--host", type=str, default="0.0.0.0")
args = parser.parse_args()

print(f"Loading embedding model: {MODEL_NAME}...")
llm = LLM(
    model=MODEL_NAME,
    tokenizer=MODEL_NAME,
    trust_remote_code=True,
    dtype="float16",
    max_model_len=8192,
)
print("Model loaded!")

from flask import Flask, request, jsonify

app = Flask(__name__)

@app.route('/v1/embeddings', methods=['POST'])
@app.route('/embeddings', methods=['POST'])
def embeddings():
    try:
        data = request.get_json()
        model_name = data.get('model', 'qwen-embedding')
        inputs = data.get('input', [])
        
        if isinstance(inputs, str):
            inputs = [inputs]
        
        outputs = llm.embeddings(inputs)
        
        result = {
            "object": "list",
            "data": [
                {
                    "object": "embedding",
                    "embedding": emb.tolist(),
                    "index": i
                }
                for i, emb in enumerate(outputs)
            ],
            "model": model_name
        }
        
        return jsonify(result)
    
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/v1/models', methods=['GET'])
def models():
    return jsonify({
        "object": "list",
        "data": [
            {
                "id": "qwen-embedding",
                "object": "model",
                "created": 1234567890,
                "owned_by": "local",
            }
        ]
    })

@app.route('/health', methods=['GET'])
def health():
    return jsonify({"status": "ok"})

if __name__ == '__main__':
    print(f"Starting embedding service on {args.host}:{args.port}...")
    app.run(host=args.host, port=args.port, debug=False)
