# Adaptive Agentic GraphRAG

[**Open the live demo**](https://adaptive-graphrag.vercel.app) · [Sample PDF](frontend/public/Sample_Resume.pdf) · [Architecture](ARCHITECTURE.md) · [Original Streamlit guide](adaptive_graphrag/README.md)

Ask questions about PDFs, see the passages behind an answer and inspect relationships extracted from the documents. A LangGraph workflow plans retrieval, gathers evidence, produces an answer and checks it before returning it.

![A sample résumé query returns a cited skills list and six graph relationships](docs/screenshots/evidence.png)

## Try it in under a minute

1. Open the [web app](https://adaptive-graphrag.vercel.app) and select **Try sample PDF**. This uploads a fictional résumé and fills in a question.
2. Leave **Use Gemini** checked for AI synthesis, or uncheck it for PDF excerpts only. Select **Execute** to ask “What skills does the candidate have?”
3. Compare the cited answer with the knowledge graph. Select **View Grounding** on the Python relationship to see the source filename.
4. Use the feedback buttons to change graph weights for subsequent queries in the same tab.

| Upload workspace | Source inspection |
| --- | --- |
| [![Workspace with PDF upload and sample button](docs/screenshots/workspace.png)](docs/screenshots/workspace.png) | [![Source dialog for the HAS_SKILL relationship](docs/screenshots/source.png)](docs/screenshots/source.png) |

Screenshots captured in Chromium with Playwright using the hosted API implementation and the included sample. The verification score is a heuristic. Always compare important claims with the original PDF.

## How the two modes differ

| | Public demo | Local Gemini app |
| --- | --- | --- |
| Answer generation | Gemini 3.5 Flash-Lite with a labeled PDF excerpt fallback | Uses Gemini to synthesize an answer from retrieved evidence |
| Retrieval | In-memory text similarity and graph traversal | In-memory fallback, optional Neo4j and ChromaDB |
| Credentials | Server-side key on Vercel, no visitor key | A Gemini API key for synthesis |
| Storage | Tab-local text and feedback, separate stores for each query | Shared process state, optional Neo4j graph writes and local memory file |
| Entry point | [hosted.py](frontend/api/hosted.py) | [index.py](frontend/api/index.py) |

**No database is required for the demo.** The server extracts text from uploads. The tab sends that text with each question so the server can rebuild the graph and text index. Refreshing clears the tab. A new upload replaces the previous selection. Use non-sensitive samples only.

When **Use Gemini** is enabled, the server sends the question and up to 12,000 characters of retrieved evidence to Google. Uploading a PDF alone does not call Gemini. The answer label shows whether Gemini or the excerpt fallback produced the result. The screenshots above show the excerpt workflow.

Set `GEMINI_API_KEY` as a sensitive production environment variable in Vercel and redeploy to enable synthesis. Keep it out of browser code and Git. Without a key the hosted app offers excerpts only. Each question can make at most one Gemini call. Per-worker limits reduce bursts, but do not set a hard spending cap across deployments. Monitor provider usage and quotas.

Choose up to five unlocked, text-based PDFs at once. The combined limits are 3 MB and 60,000 extracted characters, with up to 35 pages per PDF. The demo has no OCR. It works best with questions that use terms in the source text.

For persistent local graph data, configure `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD` and `NEO4J_DATABASE` in `frontend/api/.env`. The current ChromaDB client is ephemeral. Saving the graph alone does not save the original PDFs, vector index or chat sessions.

## How the workflow answers a question

```mermaid
flowchart TD
    Q[Question] --> P[Planner]
    P --> R[Retrieve passages and graph triples]
    R --> G[Generate answer]
    G --> V{Score at least 0.75?}
    V -->|Yes| A[Return answer and evidence]
    V -->|No| C{Retry available?}
    C -->|Yes| P
    C -->|No| F[Return insufficient evidence response]
```

The [workflow](frontend/api/src/workflow/state_machine.py) uses hybrid retrieval for uploaded documents. Reciprocal rank fusion combines passage and graph results. The verifier weights faithfulness at 50%, answer relevance at 30% and temporal validity at 20%. The default retry limit is three.

## Run locally

Use Python 3.12 and Node.js 22 or newer. From the repository root in Windows PowerShell, install the dependencies once.

```powershell
cd frontend
npm ci
cd api
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
```

Start the same backend used in the public demo from `frontend/api`.

```powershell
.\venv\Scripts\python.exe -m uvicorn hosted:app --port 8000
```

Open a second terminal at the repository root.

```powershell
cd frontend
npm run dev
```

Open [localhost:3000](http://localhost:3000). Check [API health](http://localhost:8000/api/health) if the interface cannot connect.

### Optional Gemini and Streamlit setup

From `frontend/api`, prepare the local configuration.

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
.\venv\Scripts\python.exe -m pip install streamlit graphviz pytest pytest-asyncio
```

Set `GEMINI_API_KEY` in the ignored `.env` file. Keep credentials out of Git. Gemini requests may send document text to the provider and incur usage charges. Run `index:app` in place of `hosted:app` for Gemini, or use [START_PROJECT_DEMO.bat](START_PROJECT_DEMO.bat) from the root. Keep this single-user backend local because it shares state across requests.

Run `.\venv\Scripts\python.exe -m pytest -q tests` from `frontend/api`. Some workflow tests require live Gemini access.

## Deployment and project history

Vercel builds [frontend](frontend/) as the project root. [vercel.json](frontend/vercel.json) routes API requests to the stateless FastAPI function. The [live health endpoint](https://adaptive-graphrag.vercel.app/api/health) reports the configured mode. Check the label on a completed answer to verify actual provider use.

[Ashirwad Sharma](https://github.com/Geeky-ash) started the [original project](adaptive_graphrag/). The integrated web application builds on [ketanaryan’s MultiGraph-Rag](https://github.com/ketanaryan/MultiGraph-Rag/tree/b97198d172b264876c87ff7c470742a5ab99100b).
