import logging
from fastapi import FastAPI, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session
from fastapi.staticfiles import StaticFiles
from google.genai.errors import APIError as GeminiAPIError

from app.database import Base, engine, get_db
from app.schemas import QueryRequest
from app.services.ingest_service import ingest_news
from app.services.query_service import search_news
from app.schemas.article import (
    GenerateArticleRequest,
    GeneratedArticleResponse
)
from app.schemas.assemble_cited_article_request import (
    AssembleCitedArticleRequest,
)
from app.schemas.cited_article import CitedArticleResponse
from app.schemas.cited_article_request import GenerateCitedArticleRequest

from app.generation.article_generator import (
    GEMINI_MODEL,
    generate_article
)

from app.generation.article_template import (
    build_article_html
)
from app.generation.cited_article_assembler import (
    article_to_verification_text,
    assemble_cited_article,
)

from app.generation.html_exporter import (
    save_article_html
)

from app.schemas.retrieval import (
    RetrievalRequest,
    RetrievalResponse
)

from app.retrieval.retrieval_pipeline import (
    RetrievalPipeline
)
from app.verification.claim_extractor import extract_claims
from app.verification.errors import map_gemini_error
from app.verification.orchestrator import ClaimVerificationOrchestrator
from app.verification.schemas import (
    ArticleVerificationResponse,
    VerificationRequest,
)

logger = logging.getLogger(__name__)

# Create database tables
Base.metadata.create_all(bind=engine)

retrieval_pipeline = RetrievalPipeline()

# Create FastAPI application
app = FastAPI(
    title="TrustNews API",
    version="1.0.0"
)


# CORS configuration for React frontend
app.add_middleware(
    CORSMiddleware,

    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ],

    allow_credentials=True,

    allow_methods=["*"],

    allow_headers=["*"],
)


app.mount(
    "/generated_articles",
    StaticFiles(directory="generated_articles"),
    name="generated_articles"
)

@app.get("/")
def root():
    return {
        "message": "TrustNews API is running"
    }


@app.post("/ingest")
def ingest(
    db: Session = Depends(get_db)
):
    return ingest_news(db)


@app.post("/search")
def search(
    request: QueryRequest,
    db: Session = Depends(get_db)
):
    return search_news(
        db,
        request.query,
        request.top_k
    )

@app.post(
    "/generate-article",
    response_model=GeneratedArticleResponse
)
def generate_article_endpoint(
    request: GenerateArticleRequest,
    db: Session = Depends(get_db)
):

    try:

        # =====================================================
        # 1. RETRIEVE + RERANK EVIDENCE
        # =====================================================

        retrieval_result = retrieval_pipeline.run(

            db=db,

            query=request.query,

            top_k=request.top_k
        )


        # =====================================================
        # 2. CHECK EVIDENCE
        # =====================================================

        evidence = retrieval_result.get(
            "results",
            []
        )


        context = retrieval_result.get(
            "context",
            ""
        )


        if not evidence:

            raise HTTPException(

                status_code=404,

                detail=(
                    "No relevant evidence was found "
                    "for the requested query."
                )
            )


        # =====================================================
        # 3. GENERATE ARTICLE
        # =====================================================

        article = generate_article(

            query=request.query,

            results=evidence,

            context=context
        )


        # =====================================================
        # 4. BUILD HTML
        # =====================================================

        html = build_article_html(

            query=request.query,

            article=article,

            sources=evidence
        )


        # =====================================================
        # 5. SAVE HTML
        # =====================================================

        file_path = save_article_html(

            query=request.query,

            html=html
        )


        filename = (

            file_path
            .replace("\\", "/")
            .split("/")[-1]
        )


        # =====================================================
        # 6. RETURN RESPONSE
        # =====================================================

        return {

            "title": article.get(
                "title",
                "TrustNews Article"
            ),

            "query": request.query,

            "normalized_query":
                retrieval_result.get(
                    "normalized_query",
                    request.query
                ),

            "html_file":
                f"/generated_articles/{filename}",

            "sources": evidence,

            "article": article,
        }


    except HTTPException:

        raise


    except GeminiAPIError as exc:

        logger.warning(
            "Gemini article generation API error: status=%s model=%s",
            exc.code,
            GEMINI_MODEL,
        )
        raise map_gemini_error(exc, GEMINI_MODEL) from exc


    except Exception as exc:

        raise HTTPException(

            status_code=500,

            detail=str(exc)
        )


@app.post(
    "/retrieve",
    response_model=RetrievalResponse
)
def retrieve(
    request: RetrievalRequest,
    db: Session = Depends(get_db)
):

    try:

        result = retrieval_pipeline.run(
            db=db,
            query=request.query,
            top_k=request.top_k
        )

        return result

    except Exception as exc:

        raise HTTPException(
            status_code=500,
            detail=str(exc)
        )


@app.post(
    "/generate-cited-article",
    response_model=CitedArticleResponse,
)
def generate_cited_article_endpoint(
    request: GenerateCitedArticleRequest,
    db: Session = Depends(get_db),
):
    try:
        retrieval_result = retrieval_pipeline.run(
            db=db,
            query=request.query,
            top_k=request.top_k,
        )
        evidence = retrieval_result.get("results", [])
        if not evidence:
            raise HTTPException(
                status_code=404,
                detail="No relevant evidence was found for this query.",
            )

        article = generate_article(
            query=request.query,
            results=evidence,
            context=retrieval_result.get("context", ""),
        )
        claims = extract_claims(article_to_verification_text(article))
        verification = ClaimVerificationOrchestrator(
            retrieval_pipeline=retrieval_pipeline,
            top_k=request.top_k,
        ).verify(
            claims=claims,
            initial_evidence=evidence,
            db=db,
        )
        return assemble_cited_article(
            query=request.query,
            article=article,
            verification=verification,
        )
    except HTTPException:
        raise
    except GeminiAPIError as exc:
        logger.warning(
            "Gemini cited article API error: status=%s model=%s",
            exc.code,
            GEMINI_MODEL,
        )
        raise map_gemini_error(exc, GEMINI_MODEL) from exc
    except RuntimeError as exc:
        logger.exception("Cited article generation failed.")
        raise HTTPException(
            status_code=502,
            detail=f"Cited article generation could not complete: {exc}",
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected cited article generation failure.")
        raise HTTPException(
            status_code=500,
            detail=(
                "Cited article generation failed unexpectedly. Check the "
                "backend log for details."
            ),
        ) from exc


@app.post(
    "/assemble-cited-article",
    response_model=CitedArticleResponse,
)
def assemble_cited_article_endpoint(
    request: AssembleCitedArticleRequest,
):
    try:
        return assemble_cited_article(
            query=request.query,
            article=request.article.model_dump(),
            verification=request.verification,
        )
    except Exception as exc:
        logger.exception("Cited article assembly failed.")
        raise HTTPException(
            status_code=500,
            detail=(
                "Cited article assembly failed unexpectedly. Check the "
                "backend log for details."
            ),
        ) from exc


@app.post(
    "/verify-article",
    response_model=ArticleVerificationResponse
)
def verify_article_endpoint(
    request: VerificationRequest,
    db: Session = Depends(get_db)
):
    try:
        claims = extract_claims(request.article_text)
        orchestrator = ClaimVerificationOrchestrator(
            retrieval_pipeline=retrieval_pipeline,
            top_k=request.top_k,
            max_retries=request.max_retries,
        )

        return orchestrator.verify(
            claims=claims,
            initial_evidence=request.sources,
            db=db,
            article_id=request.article_id,
        )
    except GeminiAPIError as exc:
        logger.warning(
            "Gemini verification API error: status=%s model=%s",
            exc.code,
            GEMINI_MODEL,
        )
        raise map_gemini_error(exc, GEMINI_MODEL) from exc
    except RuntimeError as exc:
        logger.exception("Claim verification failed due to an invalid response.")
        raise HTTPException(
            status_code=502,
            detail=f"Claim verification could not process a model response: {exc}",
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected claim verification failure.")
        raise HTTPException(
            status_code=500,
            detail=(
                "Claim verification failed unexpectedly. Check the backend "
                "log for the detailed error."
            ),
        ) from exc