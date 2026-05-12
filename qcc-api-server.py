#!/usr/bin/env python3
import subprocess
import json
import asyncio
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from typing import Optional, List
import uvicorn

app = FastAPI(title="QCC API Server")

class CompanySearchRequest(BaseModel):
    name: str

class RiskSearchRequest(BaseModel):
    name: str
    type: Optional[str] = "judicial"

def run_qcc_command(args: List[str], timeout: int = 60) -> dict:
    try:
        result = subprocess.run(
            ["qcc"] + args,
            capture_output=True,
            text=True,
            timeout=timeout
        )
        return {
            "success": True,
            "output": result.stdout,
            "error": result.stderr if result.stderr else None
        }
    except subprocess.TimeoutExpired:
        return {
            "success": False,
            "error": "Command timeout"
        }
    except Exception as e:
        return {
            "success": False,
            "error": str(e)
        }

@app.post("/company/search")
async def search_company(request: CompanySearchRequest):
    result = run_qcc_command(["company", "get_company_registration_info", request.name])
    return result

@app.post("/company/shareholders")
async def get_shareholders(request: CompanySearchRequest):
    result = run_qcc_command(["company", "get_shareholder_info", request.name])
    return result

@app.post("/risk/judicial")
async def get_judicial_documents(request: RiskSearchRequest):
    result = run_qcc_command(["risk", "get_judicial_documents", request.name])
    return result

@app.post("/executive/board")
async def get_board_members(request: CompanySearchRequest):
    result = run_qcc_command(["executive", "get_board_members", request.name])
    return result

@app.get("/health")
async def health():
    return {"status": "ok", "service": "qcc-api"}

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8020)
