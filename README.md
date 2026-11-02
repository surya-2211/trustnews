# TrustNews

## TrustNews: A Multi-Agent Evidence-Grounded RAG Framework for Automated News Article Generation

TrustNews is an AI-assisted news generation system designed to produce trustworthy and evidence-grounded science and technology news articles.

The system uses Retrieval-Augmented Generation (RAG) to retrieve relevant information from continuously updated trusted news sources before generating an article.

## Current Implementation

### Phase 1 - Knowledge and Retrieval Pipeline

The current implementation includes:

- RSS feed ingestion
- Article cleaning
- Text chunking
- BGE embeddings
- FAISS vector storage
- PostgreSQL metadata storage
- Semantic news retrieval
- FastAPI REST API

### Module 4 - Claim Verification

After generating an article, open its article page and select **Extract and
verify claims**. TrustNews extracts factual claims from the article, checks
them against the supplied sources, and can retrieve additional evidence using
the existing hybrid retrieval pipeline. Verification questions and initial
search queries are built from each claim locally, avoiding an extra Gemini
request per claim. Results use `SUPPORTED`, `REFUTED`,
`CONFLICTING_EVIDENCE`, or `NOT_ENOUGH_EVIDENCE`; relevance scores are not
treated as confidence.

The same workflow is available through `POST /verify-article`. Its JSON body
accepts `article_text`, optional `article_id`, a `sources` array, `top_k`, and
`max_retries`. The response includes extracted claims, verdicts, source
provenance, retrieval attempts, and a per-article summary. Each claim result
also includes an ordered `steps` array that records inquiry generation,
initial evidence, retrieval, evidence ranking, judge decisions, and retry
outcomes, with the inputs and outputs for each executed step. Confidence is
currently returned as `null` because the LLM score is not calibrated.

### Cited Article Workflow

The frontend follows the staged article workflow:

1. **Generate Article** calls `POST /generate-article`, which returns the
   generated article structure and sources alongside the saved classic HTML
   page.
2. **Extract and verify claims** sends that article text and its sources to
   `POST /verify-article`. The page displays the verdicts, evidence, and
   expandable inquiry, retrieval, evidence, and judge steps.
3. **Generate Cited Article** sends the already generated article and
   verification response to `POST /assemble-cited-article`. This deterministic
   assembly step reuses the shown results instead of generating or verifying
   the article again. It adds inline citation markers, source metadata in
   `references`, and retains the verification traces. Citation numbers come
   from the evidence selected for each claim; a source passage does not need
   to repeat the claim verbatim. Claim extraction also returns an exact
   `article_quote` so paraphrased claim descriptions still map to the precise
   sentence that receives the inline citation. Invalid quotes are rejected
   instead of silently omitting citations. The reference list follows the
   article conclusion. Refuted, conflicting, and insufficiently supported
   text is explicitly qualified; only verdict-appropriate evidence is cited.

The one-shot `POST /generate-cited-article` endpoint remains available for
clients that prefer a single request to run retrieval, article generation,
claim extraction, verification, and citation assembly together.

Example request:

```json
{
  "query": "Recent developments in battery recycling",
  "top_k": 5
}
```

In the frontend, citations link to their references. **Edit Article** opens a
draft editor; **Cancel** discards the draft, while **Save Changes** preserves
edits and marks the article as edited since verification. Saved edits are not
automatically reverified. **Download PDF** exports the current article,
including citations, references, and a notice when saved edits have not been
reverified. The generated article and editor state remain available while
using the search interface.

Set `GEMINI_API_KEY` and, if needed, `GEMINI_MODEL` in `.env`. The model
defaults to `gemini-2.5-flash`; it must be available to the configured Gemini
API key and support content generation.

Run the deterministic Module 4 tests from the project root:

```powershell
.\.venv\Scripts\python.exe -m unittest app.tests.test_claim_verification -v
```
