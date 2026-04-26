class ResultAggregator {
  constructor(config) {
    this.config = config;
  }

  aggregate(vectorResults, bm25Results, options = {}) {
    const vectorWeight = options.vectorWeight || this.config.get('search.hybrid.vectorWeight', 0.6);
    const bm25Weight = options.bm25Weight || this.config.get('search.hybrid.bm25Weight', 0.4);
    const limit = options.limit || this.config.get('search.defaultLimit', 10);

    const scoreMap = new Map();

    for (let i = 0; i < vectorResults.length; i++) {
      const result = vectorResults[i];
      const score = (1 / (i + 60)) * vectorWeight;
      const id = result.id || this.generateId(result);
      if (scoreMap.has(id)) {
        scoreMap.get(id).vectorScore = score;
        scoreMap.get(id).vectorRank = i + 1;
      } else {
        scoreMap.set(id, { ...result, id, vectorScore: score, bm25Score: 0, vectorRank: i + 1, bm25Rank: null });
      }
    }

    for (let i = 0; i < bm25Results.length; i++) {
      const result = bm25Results[i];
      const score = (1 / (i + 60)) * bm25Weight;
      const id = result.id || this.generateId(result);
      if (scoreMap.has(id)) {
        scoreMap.get(id).bm25Score = score;
        scoreMap.get(id).bm25Rank = i + 1;
      } else {
        scoreMap.set(id, { ...result, id, vectorScore: 0, bm25Score: score, vectorRank: null, bm25Rank: i + 1 });
      }
    }

    const results = Array.from(scoreMap.values());
    for (const result of results) {
      result.rrfScore = result.vectorScore + result.bm25Score;
    }

    results.sort((a, b) => b.rrfScore - a.rrfScore);

    return results.slice(0, limit);
  }

  async rerank(results, query, options = {}) {
    if (!this.config.get('search.rerank.enabled', true)) {
      return results;
    }

    const rerankModel = this.config.get('search.rerank.model', 'jina-reranker-v2-base-multilingual');
    const rerankUrl = this.config.get('embedding.baseUrl', 'http://localhost:9997/v1');

    try {
      const response = await fetch(`${rerankUrl}/rerank`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: rerankModel,
          query,
          documents: results.map(r => r.abstract || r.content || ''),
          top_n: options.limit || results.length
        })
      });

      if (!response.ok) {
        console.warn('[ResultAggregator] Rerank failed, using original order');
        return results;
      }

      const data = await response.json();
      const reranked = [];
      
      for (const item of data.results || []) {
        const original = results[item.index];
        if (original) {
          reranked.push({
            ...original,
            rerankScore: item.relevance_score,
            finalScore: item.relevance_score
          });
        }
      }

      return reranked;
    } catch (error) {
      console.warn('[ResultAggregator] Rerank error:', error.message);
      return results;
    }
  }

  deduplicate(results) {
    const seen = new Set();
    return results.filter(result => {
      const key = result.abstract?.toLowerCase() || result.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  generateId(result) {
    const crypto = require('crypto');
    const content = result.abstract || result.content || JSON.stringify(result);
    return crypto.createHash('md5').update(content).digest('hex').substring(0, 12);
  }
}

module.exports = { ResultAggregator };
