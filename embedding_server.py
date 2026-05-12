#!/usr/bin/env python3
import os
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '3'
os.environ['TOKENIZERS_PARALLELISM'] = 'false'

from flask import Flask, request, jsonify
from sentence_transformers import SentenceTransformer
import torch

app = Flask(__name__)

MODEL_NAME = "/mnt/workdata/model/models--sentence-transformers--all-MiniLM-L6-v2"
PORT = 9997

print(f"Loading model: {MODEL_NAME}...")
model = SentenceTransformer(MODEL_NAME)
device = "cuda" if torch.cuda.is_available() else "cpu"
model.to(device)
print(f"Model loaded on {device}")

@app.route('/v1/embeddings', methods=['POST'])
@app.route('/embeddings', methods=['POST'])
def embeddings():
    try:
        data = request.get_json()
        
        model_name = data.get('model', 'bge-small-zh-v1.5')
        inputs = data.get('input', [])
        
        if isinstance(inputs, str):
            inputs = [inputs]
        
        embeddings = model.encode(inputs, normalize_embeddings=True, device=device)
        
        result = {
            "object": "list",
            "data": [
                {
                    "object": "embedding",
                    "embedding": emb.tolist(),
                    "index": i
                }
                for i, emb in enumerate(embeddings)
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
                "id": "bge-small-zh-v1.5",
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
    print(f"Starting embedding service on port {PORT}...")
    app.run(host='0.0.0.0', port=PORT, debug=False)
