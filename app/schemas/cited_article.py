from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field

from app.verification.schemas import VerificationStep, VerificationSummary


class CitedArticleSection(BaseModel):
    heading: str
    paragraphs: List[str]


class CitedArticleReference(BaseModel):
    citation_id: int
    source_title: str = ""
    publisher: str = ""
    publication_date: Optional[str] = None
    url: str = ""
    evidence_ids: List[str]


class CitedClaimVerification(BaseModel):
    claim_id: str
    claim_text: str
    article_quote: Optional[str] = None
    verdict: str
    confidence: Optional[float] = None
    evidence_ids: List[str]
    citation_ids: List[int]
    mapped_to_article: bool
    steps: List[VerificationStep] = Field(default_factory=list)


class CitedArticleResponse(BaseModel):
    article_id: str
    query: str
    title: str
    summary: str
    sections: List[CitedArticleSection]
    references: List[CitedArticleReference]
    claim_verification: List[CitedClaimVerification]
    verification_summary: VerificationSummary
    generated_at: datetime
    edited_since_verification: bool = False
